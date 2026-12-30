// 浏览器内离线装订静态试镜页。每句只画一次，声音与字幕共用同一组起止时间。
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output } from 'mediabunny';
import { FilmMix } from '../../../src/client/studio/mix';
import { wave } from '../../../src/client/voice-audio';
import { LEAD, SAMPLE_RATE, compressSpeech } from '../../../src/client/studio/media';
import { timedText } from '../../../src/shared/studio-subtitles';
import { sources } from './cast.mjs';
import { printCard } from './plates.mjs';

async function artbook() {
  return new Map(
    await Promise.all(
      Object.keys(sources).map(async (name) => {
        const image = new Image();
        image.src = '/reference/' + name;
        await image.decode();
        return [name, image];
      }),
    ),
  );
}

// 同一候选沿用相同的微调。改变回放速率时音高和时长一起变，随后再统一响度。
async function colorVoice(input, { semitones, treble }) {
  if (!semitones && !treble) return input;
  const rate = 2 ** (semitones / 12);
  const ctx = new OfflineAudioContext(1, Math.ceil(input.length / rate), SAMPLE_RATE);
  const source = ctx.createBufferSource();
  source.buffer = input;
  source.playbackRate.value = rate;
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.value = 950;
  shelf.gain.value = treble;
  source.connect(shelf).connect(ctx.destination);
  source.start();
  return ctx.startRendering();
}

// 只收掉首尾多余的静音，保留包袱之前的气口以及不同声线原有的语速。
async function normalize(decoder, bytes, id, tuning) {
  const decoded = await decoder.decodeAudioData(bytes);
  const input = tuning ? await colorVoice(decoded, tuning) : decoded;
  const src = input.getChannelData(0);
  let from = src.length,
    to = 0,
    peak = 0,
    power = 0,
    active = 0;
  const step = SAMPLE_RATE / 100;
  for (let pos = 0; pos < src.length; pos += step) {
    const part = src.subarray(pos, pos + step);
    let sum = 0;
    for (const v of part) {
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
    if (sum > 0.003 ** 2 * part.length) {
      from = Math.min(from, pos);
      to = pos + part.length;
    }
    if (sum > 0.01 ** 2 * part.length) {
      power += sum;
      active += part.length;
    }
  }
  if (active < SAMPLE_RATE * 0.15) throw Error('没有足够的有效声音 ' + id);
  const gain = Math.min(0.1 / Math.sqrt(power / active), 0.86 / peak);
  const samples = src.subarray(Math.max(0, from - 7 * step), to + 13 * step);
  const output = decoder.createBuffer(1, samples.length, SAMPLE_RATE);
  const dest = output.getChannelData(0);
  for (let i = 0; i < dest.length; i++)
    dest[i] = samples[i] * gain * Math.min(1, i / 120, (dest.length - i) / 120);
  return output;
}

// 只收紧两个发音之间的长静音，留下起音和尾韵。揭底和反问保留较长停顿。
function closeGaps(samples, limit) {
  const step = SAMPLE_RATE / 100;
  let first = 0,
    written = 0,
    quiet = 0;
  for (let i = 0; i < samples.length; i += step) {
    const block = samples.subarray(i, i + step);
    let power = 0;
    for (const x of block) power += x * x;
    if (power < 0.004 ** 2 * block.length) {
      quiet += step;
      continue;
    }
    if (quiet > limit && i > quiet) {
      const end = i - quiet + Math.floor(limit / 2);
      samples.copyWithin(written, first, end);
      written += end - first;
      first = end + (quiet - limit);
    }
    quiet = 0;
  }
  samples.copyWithin(written, first);
  return samples.subarray(0, written + samples.length - first);
}

// “我还没出局呢”后面的“有吸管吗”放轻。三版换气位置不同，按句中气口定位，找不到则保留原声。
function softenQuestion(pcm) {
  const step = Math.round(SAMPLE_RATE / 100);
  let quiet = 0;
  for (let i = Math.floor(pcm.length * 0.32); i + step < pcm.length * 0.68; i += step) {
    let energy = 0;
    for (const v of pcm.subarray(i, i + step)) energy += v * v;
    quiet = energy < 0.008 ** 2 * step ? quiet + 1 : 0;
    if (quiet < 12) continue;
    for (let j = i; j < pcm.length; j++) pcm[j] *= 1 - 0.36 * Math.min(1, (j - i) / (step * 3));
    break;
  }
}

export async function audition({ id, mp3, original, tuning }) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const bytes = Uint8Array.from(atob(mp3), (c) => c.charCodeAt(0));
  const take = await normalize(decoder, bytes.buffer, id, tuning);
  let pcm = take.getChannelData(0);
  if (!original) {
    const hold = ['table-11', 'table-14', 'table-18', 'table-19', 'table-20'].includes(id);
    const gap = tuning ? (hold ? 0.4 : 0.24) : hold ? 0.32 : 0.18;
    pcm = closeGaps(pcm, Math.round(gap * SAMPLE_RATE));
    if (tuning && id === 'table-20') softenQuestion(pcm);
    if (
      !tuning &&
      ['table-01', 'table-02', 'table-05', 'table-07', 'table-08', 'table-12'].includes(id)
    )
      pcm = compressSpeech(pcm);
  }
  const buffer = new Uint8Array(await wave(pcm).arrayBuffer());
  let encoded = '';
  for (let i = 0; i < buffer.length; i += 16000)
    encoded += String.fromCharCode(...buffer.subarray(i, i + 16000));
  return btoa(encoded);
}

export async function render(scene) {
  const art = await artbook();
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const mix = new FilmMix(0.21, new AbortController().signal);
  const segment = { part: scene.id === 'table' ? 'game' : 'review', scene: { night: false } };
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 4_500_000 });
  const audio = new AudioBufferSource({ codec: 'aac', bitrate: 192_000 });
  output.addVideoTrack(video);
  output.addAudioTrack(audio, { languageCode: 'zho' });
  const rows = [];
  let poster = '';
  try {
    await output.start();
    for (const [index, line] of scene.lines.entries()) {
      const response = await fetch('/audio/' + line.id + (scene.prepared ? '.wav' : '.mp3'));
      if (!response.ok) throw Error('缺少录音 ' + line.id);
      const bytes = await response.arrayBuffer();
      const pcm = scene.prepared
        ? await decoder.decodeAudioData(bytes)
        : await normalize(decoder, bytes, line.id);
      const last = index === scene.lines.length - 1;
      const hold = last ? 1.25 : line.id === 'table-17' ? 0.7 : 0.36;
      const start = rows.at(-1)?.end ?? 0;
      const end = Math.ceil((start + LEAD + pcm.duration + hold) * 20) / 20;
      const duration = end - start;
      printCard(canvas, art, scene, line);
      if (!index) poster = canvas.toDataURL('image/jpeg', 0.94).split(',')[1];
      const block = await mix.block(segment, duration, pcm, last);
      // 为播放器提供稳定的时钟，重复同一张静态页面，每次翻页均可单独定位。
      const encode = async () => {
        const count = Math.ceil(duration * 2);
        for (let n = 0; n < count; n++)
          await video.add(start + (n * duration) / count, duration / count, { keyFrame: n === 0 });
      };
      await Promise.all([encode(), audio.add(block)]);
      rows.push({ id: line.id, key: line.key, name: line.name, text: line.text, start, end });
    }
    await output.finalize();
    if (!target.buffer) throw Error('没有生成试镜文件');
    const a = document.createElement('a');
    a.download = scene.id + '.mp4';
    a.href = URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }));
    a.click();
    const { srt } = timedText(
      rows.map((r) => ({ ...r, actor: r.name, kind: 'speech', title: scene.title, day: 1 })),
    );
    return { poster, rows, srt };
  } finally {
    if (output.state === 'started') await output.cancel();
  }
}
