import { resample } from './grok-master.mjs';

// 24 kHz 单声道。只改 02 的短时频谱幅度，用它原来的相位和帧位置重叠相加。
// 每帧 32 ms，每 8 ms 分析一次。填零到 1024 点后做实数信号的全谱 FFT。
const rate = 24000,
  hop = 192,
  half = hop * 2,
  size = 1024,
  bins = size / 2 + 1;
const hz = rate / size;
const hann = Float64Array.from(
  { length: half * 2 },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (2 * half)),
);
const sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
const cos = sin.map((_, i) => Math.cos((2 * Math.PI * i) / size));
function fft(re, im, inverse = false) {
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j |= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let k = 1; k < size; k *= 2) {
    const step = size / (2 * k);
    for (let a = 0; a < size; a += 2 * k)
      for (let j = 0; j < k; j++) {
        const l = a + j,
          r = l + k,
          c = cos[j * step],
          s = inverse ? sin[j * step] : -sin[j * step];
        const u = c * re[r] - s * im[r],
          v = s * re[r] + c * im[r];
        re[r] = re[l] - u;
        im[r] = im[l] - v;
        re[l] += u;
        im[l] += v;
      }
  }
  if (inverse) for (let i = 0; i < 2 * half; i++) re[i] /= size;
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const db = (x) => 20 * Math.log10(x + 1e-8);
const amp = (x) => 10 ** (x / 20);
const mix = (a, b, x) => a + (b - a) * x;
function at(x, b) {
  const p = clamp(b, 0, x.length - 1),
    i = Math.min(x.length - 2, Math.floor(p));
  return mix(x[i], x[i + 1], p - i);
}

// 多次滑动平均去掉谐波间的凹陷，得到连续的频谱包络。高频用更宽的平滑带宽。
function smooth(v) {
  const sum = new Float64Array(bins + 1);
  for (let k = 0; k < bins; k++) sum[k + 1] = sum[k] + v[k];
  for (let k = 0; k < bins; k++) {
    const h = 8 + Math.round(0.024 * k),
      lo = Math.max(0, k - h),
      hi = Math.min(bins, k + h + 1);
    v[k] = (sum[hi] - sum[lo]) / (hi - lo);
  }
}
function windowed(x, pos) {
  const re = new Float64Array(size),
    im = new Float64Array(size);
  for (let i = 0; i < 2 * half; i++) re[i] = (x[pos + i] ?? 0) * hann[i];
  fft(re, im);
  return { re, im };
}
function analysis(x) {
  const frames = [];
  for (let pos = -half - hop; pos < x.length; pos += hop) {
    const { re, im } = windowed(x, pos);
    const env = new Float64Array(bins);
    let low = 0,
      total = 0;
    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      total += p;
      if (k * hz < 3100) low += p;
      env[k] = Math.sqrt(p);
    }
    const original = env.slice();
    smooth(env);
    smooth(env);
    smooth(env);
    for (let k = 0; k < bins; k++) env[k] = db(env[k]);
    const level = 10 * Math.log10(total / (size * half * 0.375) + 1e-13);
    const voice =
      clamp((level + 48) / 19, 0, 1) * clamp((low / (total + 1e-12) - 0.14) / 0.6, 0, 1);
    frames.push({ env, level, voice, original });
  }
  return frames;
}
const bell = (f, center, width) => Math.exp(-0.5 * ((f - center) / width) ** 2);

// 对同一句不同录音做动态时间规整。只用对方的幅度包络，不拼入音节或复制相位。
// 比较宽频带的相对能量，不以声音高低判断字的位置。小步走允许吞音和不同长度的停顿。
const centers = [
  360, 590, 820, 1080, 1350, 1620, 1920, 2240, 2600, 3020, 3500, 4040, 4800, 5800, 7200, 8700,
];
function features({ env, level }) {
  const v = centers.map((h) => at(env, h / hz)),
    max = Math.max(...v);
  return Float64Array.from([
    clamp(level + 48, 0, 30) * 1.45,
    ...v.map((y) => clamp(y - max, -32, 0)),
  ]);
}
function align(src, guide) {
  const a = src.map(features),
    b = guide.map(features);
  const n = a.length,
    m = b.length;
  const dir = new Uint8Array(n * m);
  const prev = new Float64Array(m + 1).fill(Infinity);
  prev[0] = 0;
  const next = new Float64Array(m + 1);
  for (let i = 0; i < n; i++) {
    next[0] = Infinity;
    for (let j = 0; j < m; j++) {
      let cost = 0;
      for (let f = 0; f < a[i].length; f++) cost += (a[i][f] - b[j][f]) ** 2;
      const diag = prev[j],
        up = prev[j + 1] + 88,
        left = next[j] + 88;
      const best = Math.min(diag, up, left);
      dir[i * m + j] = best === diag ? 0 : best === up ? 1 : 2;
      next[j + 1] = best + cost + 4500 * (i / n - j / m) ** 2;
    }
    prev.set(next);
  }
  // 回溯时对同一帧覆盖的多个时间点取中点。
  let j = m - 1;
  const map = new Int32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const last = j;
    while (j > 0 && dir[i * m + j] === 2) j--;
    map[i] = Math.round((last + j) / 2);
    if (j > 0 && !dir[i * m + j]) j--;
  }
  return src.map((_, i) => guide[map[i]]);
}

function curve(frame, profile, target) {
  const { voice, env } = frame;
  const out = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    const f = k * hz;
    const blend = clamp((f - 310) / 530, 0, 1) * clamp((8400 - f) / 2500, 0, 1);
    const shifted = at(env, k / (profile.scale ?? 1));
    const moved = target
      ? mix(
          shifted,
          at(target.env, k / (profile.ratio ?? 1)) + frame.level - target.level,
          profile.transfer * target.voice,
        )
      : shifted;
    let delta = clamp(moved - env[k], -11, 10) * voice * blend;
    for (const [center, width, gain] of profile.eq)
      delta += bell(f, center, width) * gain * (0.32 + 0.68 * voice);
    // 在浊音里仅收敛较突出的高频谐波，同时保留不规则的气声与清辅音。
    if (profile.soften) {
      const crest = db(frame.original[k]) - env[k];
      const high = clamp((f - 1300) / 1400, 0, 1) * clamp((10400 - f) / 2600, 0, 1);
      delta -= clamp(crest, -10, 7) * voice * high * profile.soften;
    }
    out[k] = delta;
  }
  return out;
}
function render(x, curves) {
  const out = new Float64Array(x.length);
  for (let n = 0; n < curves.length; n++) {
    const pos = (n - 1) * hop - half;
    const { re, im } = windowed(x, pos);
    const dbs = curves[n],
      left = curves[n - 1] ?? dbs,
      right = curves[n + 1] ?? dbs;
    let before = 0,
      after = 0;
    for (let k = 0; k < bins; k++) {
      const gain = amp(0.25 * left[k] + 0.5 * dbs[k] + 0.25 * right[k]);
      const p = re[k] ** 2 + im[k] ** 2;
      before += p;
      after += p * gain * gain;
      re[k] *= gain;
      im[k] *= gain;
      if (k && k < size / 2) {
        re[size - k] = re[k];
        im[size - k] = -im[k];
      }
    }
    const g = clamp(Math.sqrt((before + 1e-12) / (after + 1e-12)), 0.55, 1.85);
    fft(re, im, true);
    for (let i = Math.max(-pos, 0); i < Math.min(out.length - pos, 2 * half); i++)
      out[pos + i] += (g * re[i] * hann[i]) / 1.5;
  }
  return Float32Array.from(out);
}
// 只用于标明降调的候选。变速后对齐相邻的波形，拉回 02 的句长和节奏。
// 每 12 ms 选一帧。在目标位置前后 5 ms 以内，优先衔接得上、能量也接近的周期。
function lower(input, semitones) {
  const v = 2 ** (-semitones / 12);
  const x = resample(input, v, 0, Math.ceil(input.length / v));
  const step = 288,
    range = 120;
  const y = new Float32Array(input.length);
  y.set(x.subarray(0, 2 * step));
  for (let j = step; j < y.length; j += step) {
    const loc = Math.round(j / v),
      w = Math.min(step, y.length - j);
    let best = -Infinity,
      start = loc;
    for (let i = loc - range; i <= Math.min(loc + range, x.length - w); i++) {
      let corr = 0,
        power = 1e-10;
      for (let k = 0; k < w; k += 2) {
        const a = x[i + k],
          b = y[j + k];
        corr += a * b;
        power += a * a + b * b;
      }
      const score = (2 * corr) / power - 0.16 * ((i - loc) / range) ** 2;
      if (score > best) {
        best = score;
        start = i;
      }
    }
    for (let k = 0; k < w; k++) {
      const mix = 0.5 - 0.5 * Math.cos((Math.PI * k) / step);
      y[j + k] += mix * (x[start + k] - y[j + k]);
    }
    y.set(x.subarray(start + step, start + Math.min(2 * step, y.length - j)), j + w);
  }
  return y;
}

export function tone(x, profile, reference) {
  if (profile.drop) x = lower(x, profile.drop);
  const src = analysis(x);
  const target = reference ? align(src, analysis(reference)) : null;
  return render(
    x,
    src.map((frame, i) => curve(frame, profile, target?.[i])),
  );
}
