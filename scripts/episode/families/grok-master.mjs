// 同一次配音，保留原有的移调量。用窗化 sinc 在小数采样点取值，避免线性插值削弱高频。
const rate = 24000;
export function resample(raw, speed, start, length) {
  const dst = new Float32Array(length);
  // 加快补录时先把通带收至新奈奎斯特频率以内，不让齿音折回可听频段。
  const cutoff = speed > 1 ? 0.96 / speed : 1;
  const radius = speed > 1 ? 40 : 20;
  for (let i = 0; i < length; i++) {
    const p = (i + start) * speed;
    const k = Math.floor(p);
    let y = 0,
      sum = 0;
    for (let j = k - radius + 1; j <= k + radius; j++) {
      const t = Math.PI * (p - j);
      const w = (t === 0 ? cutoff : Math.sin(t * cutoff) / t) * (0.5 + 0.5 * Math.cos(t / radius));
      y += (raw[j] ?? 0) * w;
      sum += w;
    }
    dst[i] = y / sum;
  }
  return dst;
}

// 零相位滤波，正反两遍提取同一频带，不移动辅音或字头。
function band(signal, freq, q, type = 'bandpass') {
  const w = (2 * Math.PI * freq) / rate,
    a = Math.sin(w) / (2 * q),
    c = Math.cos(w);
  const b0 = type === 'highpass' ? (1 + c) / 2 : type === 'lowpass' ? (1 - c) / 2 : a;
  const b1 = type === 'highpass' ? -2 * b0 : type === 'lowpass' ? 2 * b0 : 0;
  const b2 = type === 'bandpass' ? -a : b0;
  const out = signal.slice();
  for (const reverse of [false, true]) {
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const j = reverse ? out.length - i - 1 : i,
        x = out[j];
      const y = (b0 * x + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - a) * y2) / (1 + a);
      out[j] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
  }
  return out;
}
const amp = (db) => 10 ** (db / 20);
function tilt(signal, freq, gain, type) {
  const b = band(signal, freq, Math.SQRT1_2, type);
  const scale = amp(gain) - 1;
  for (let i = 0; i < signal.length; i++) signal[i] += b[i] * scale;
}
function energy(samples) {
  let sum = 0;
  for (const y of samples) sum += y * y;
  return sum;
}
// 用相同的高通和高频加权比较波形能量，防止试听偏爱较响的一条。
function level(src) {
  const y = band(src, 45, Math.SQRT1_2, 'highpass');
  tilt(y, 1600, 4, 'highpass');
  return energy(y);
}
export function match(input, model, lengthRatio = 1) {
  let peak = 0;
  for (const y of input) peak = Math.max(peak, Math.abs(y));
  if (!(peak > 0)) throw Error('Grok 试听段缺少有效波形');
  const gain = Math.min(Math.sqrt((level(model) / level(input)) * lengthRatio), 0.895 / peak);
  for (let i = 0; i < input.length; i++) input[i] *= gain;
  return input;
}
// 三个 10 ms 帧估计局部能量，只在该频带突出时衰减，帧间插值避免音量跳变。
function soften(signal, freq, q, depth, threshold) {
  const b = band(signal, freq, q);
  const step = 240;
  const gain = new Float32Array(Math.ceil(b.length / step));
  for (let n = 0; n < gain.length; n++) {
    const a = step * n;
    const p = energy(b.subarray(Math.max(0, a - step), a + 2 * step)) / (step * 3);
    gain[n] = amp((-depth * p) / (p + amp(threshold) ** 2)) - 1;
  }
  for (let i = 0; i < signal.length; i++) {
    const j = Math.floor(i / step);
    const t = i / step - j;
    signal[i] += b[i] * (gain[j] + ((gain[j + 1] ?? gain[j]) - gain[j]) * t);
  }
}

function restore(raw, reference, tuning, { start, cuts }) {
  const speed = Math.fround(2 ** (tuning.semitones / 12));
  const step = rate / 100;
  const length = reference.length + cuts.reduce((n, [, amount]) => n + amount * step, 0);
  if (Math.abs((start * step + length) * speed - raw.length) > 2)
    throw Error('原版 Grok 的录音时长变化，请先核对裁切位置');
  const s = resample(raw, speed, start * step, length);
  let dst = 0,
    from = 0;
  for (const [offset, removed] of cuts) {
    const end = offset * step;
    s.copyWithin(dst, from, end);
    dst += end - from;
    from = end + removed * step;
  }
  s.copyWithin(dst, from);
  const x = s.subarray(0, reference.length);
  for (let j = 0; j < 120; j++) {
    x[j] *= j / 120;
    x[x.length - 1 - j] *= j / 120;
  }
  // 保住元音的厚度，软化突出的鼻音和尖亮字头，保留高频的气息。
  tilt(x, 480, 1.55, 'lowpass');
  soften(x, 735, 1.8, 2.65, -31);
  soften(x, 1510, 1.75, 3.75, -30);
  soften(x, 4310, 1.6, 4.1, -36);
  tilt(x, 6850, 2.9, 'highpass');
  return match(x, reference);
}
const frame = (s) => Math.round(s * rate);
function repair(input, supplement, patches) {
  if (!patches.length) return input;
  const out = input.slice();
  for (const [left, right, srcA, srcB, speed] of patches) {
    const part = supplement.subarray(frame(srcA), frame(srcB));
    const target = out.subarray(frame(left), frame(right));
    const moved = resample(part, speed, 0, Math.floor(part.length / speed));
    if (frame(srcB) > supplement.length || !part.length || moved.length > target.length)
      throw Error('请重新核对 Grok 的补录切点');
    tilt(moved, 460, 1.1, 'lowpass');
    soften(moved, 1530, 1.5, 3, -28);
    soften(moved, 4350, 1.6, 3.8, -34);
    match(moved, target);
    const gap = target.length - moved.length;
    const at = Math.min(1680, Math.round(gap * 0.4));
    // 落点选在无声处，首尾留短淡变，避免直接拼接时的瞬态。
    for (let j = 0; j < target.length; j++)
      target[j] *= Math.max(0, 1 - Math.min(j, target.length - 1 - j) / 160);
    for (let j = 0; j < moved.length; j++)
      target[at + j] += moved[j] * Math.min(1, j / 320, (moved.length - 1 - j) / 480);
  }
  // 每段已对齐响度，保留剪点以外 01 的逐样本原值。
  return out;
}

export function polishGrok(line, reference, original, pickup) {
  const first = restore(original, reference, line.tuning, line.edit);
  return [first, repair(first, pickup, line.edit.patches)];
}

// 03 始终以原始采样率播放。只在听审过的停顿中收短留白，保持元音、重音和辅音完整。
export function naturalGrok(raw, reference, { duration, keep, breath }) {
  const ms = rate / 1000;
  if (raw.length !== duration * ms) throw Error('Grok 03 录音长度有变，请重新听审并标记气口');
  const result = new Float32Array(keep.reduce((n, [a, b]) => n + (b - a) * ms, 0));
  let dest = 0;
  for (const [start, end] of keep) {
    const part = raw.subarray(start * ms, end * ms);
    for (let i = 0; i < part.length; i++) {
      let gain = Math.min(1, i / 128, (part.length - 1 - i) / 180);
      if (breath) {
        // 「教教我」之后的短吸气比对白贴耳。保留呼吸，两端各用约 33 ms 平滑过渡。
        const [from, to, db] = breath,
          t = start + i / ms;
        gain *= 1 - (1 - amp(db)) * Math.min(1, Math.max(0, Math.min(t - from, to - t) * 0.03));
      }
      result[dest++] = part[i] * gain;
    }
  }
  // 03 每句可长可短，按平均响度匹配。旧版补录补静音至目标长度，仍按整段能量匹配。
  return match(result, reference, result.length / reference.length);
}
