// 只读本片缓存。试音使用独立目录，保留正式样片和录音，不改定选。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { casting, dest } from './casting.mjs';
import { grokLines, voices, take, control } from './grok.mjs';
import { montage } from './edit.mjs';
import { page as template } from './screen.mjs';

const out = dest + '/grok';
const codes = ['old', ...voices.map((_, i) => String.fromCharCode(65 + i))];
const roles = [
  '竞选 · 接茬',
  '质疑 · 小猫',
  '归票 · 猫爬架',
  '试探 · 那把枪',
  '决断 · 出九号',
  '复盘 · 认错',
  '反问 · 教教我',
];

// 每句按实际单声道 PCM 取峰值。方便对照“烫嘴”和反问之间的气口。
function waveform(wav) {
  const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
  const peaks = Array(50).fill(0);
  for (let i = 0; i < samples.length; i++) {
    const k = Math.floor((i * peaks.length) / samples.length);
    peaks[k] = Math.max(peaks[k], Math.abs(samples[i]));
  }
  return peaks.map((p) => Math.round(32 * Math.sqrt(p / 32768)));
}

async function unpack(tab, job, file) {
  const { audio: mp3 } = JSON.parse(await readFile(job.path, 'utf8'));
  // 只统一响度和两端静音。保留音区、句内停顿与呼吸。
  const data = await tab.evaluate((opts) => globalThis.Pilot.audition(opts), {
    id: job.id,
    mp3,
    original: true,
  });
  const buf = Buffer.from(data, 'base64');
  await writeFile(out + '/' + file, buf);
  return buf;
}

// 同一句按样片原版、A 到 E 的顺序播放。采样率和声道与本片 WAV 一致。
async function quickListen(parts) {
  const gap = Buffer.alloc(Math.round(parts[0].readUInt32LE(28) * 0.55));
  const wav = Buffer.concat([parts[0], ...parts.slice(1).flatMap((p) => [gap, p.subarray(44)])]);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  await writeFile(out + '/quick.wav', wav);
}

function clipsFor(film, files, lines) {
  for (const { seat, request, id } of casting(film)) {
    const shot = film.scenes.find((s) => s.seat === seat && s.text === request.text);
    shot.clip = '/audio/' + id + '.wav';
    files.set(shot.clip, dest + shot.clip);
  }
  const shots = montage(film.scenes);
  const indices = lines.map((l) =>
    shots.findIndex((s) => s.seat === l.seat && s.text === l.request.text),
  );
  const [campaign, retort, call, gun, decision, reply, ask] = indices;
  // 与正片相邻的原话一并入镜。两次归票保留原有的阶段卡。
  const parts = [
    shots.slice(campaign - 1, campaign + 1),
    shots.slice(retort, call + 1),
    shots.slice(gun, decision + 1),
    shots.slice(reply - 1, ask + 2),
  ];
  const sceneList = parts.flat();
  const actors = sceneList.map((s) => film.cast[s.seat - 1]?.name ?? '-').join(' ');
  if (indices.includes(-1) || actors !== 'GEMINI Grok Grok - Grok Grok - Grok GLM Grok Grok DOUBAO')
    throw Error('请核对 Grok 试镜的片段和接话顺序');
  return {
    sceneList,
    indices: indices.map((i) => sceneList.indexOf(shots[i])),
    chapters: parts.map((part) => sceneList.indexOf(part[0])),
  };
}

export async function packGrok(tab, files, film) {
  const { cast } = film;
  const lines = grokLines(film);
  const { sceneList, indices, chapters } = clipsFor(film, files, lines);
  await mkdir(out + '/audio', { recursive: true });
  const { stills } = await tab.evaluate(
    ([data, ix]) => globalThis.Pilot.proof(data, ix),
    [{ cast, shots: sceneList }, indices],
  );
  for (const [i, index] of indices.entries())
    await writeFile(out + '/line-' + i + '.jpg', Buffer.from(stills[index], 'base64'));
  await unpack(tab, lines[1], 'audio/raw.wav');
  await unpack(tab, control(lines[1]), 'audio/neutral.wav');
  const samples = [];
  const options = [];
  for (const [n, code] of codes.entries()) {
    const shots = sceneList.map((s) => ({ ...s }));
    const clips = [];
    for (const [i, line] of lines.entries()) {
      const shot = shots[indices[i]];
      let file = '..' + shot.clip;
      let wav;
      if (n !== 0) {
        file = 'audio/' + code + '-' + i + '.wav';
        wav = await unpack(tab, take(line, i, voices[n - 1]), file);
        shot.clip = '/grok/' + file;
        files.set(shot.clip, out + '/' + file);
      } else wav = await readFile(dest + shot.clip);
      if (i === 6) samples.push(wav);
      clips.push({ file, seconds: (wav.length - 44) / wav.readUInt32LE(28), peaks: waveform(wav) });
    }
    options.push({ code, clips, shots });
  }
  await quickListen(samples);
  console.log('干声就绪', options.length * lines.length, '句及两组对照');
  const versions = [];
  for (const { code, clips, shots } of options) {
    const [download, { rows }] = await Promise.all([
      tab.waitForEvent('download', { timeout: 180000 }),
      tab.evaluate((data) => globalThis.Pilot.encode(data), { cast, shots }),
    ]);
    await download.saveAs(out + '/' + code + '.mp4');
    const starts = chapters.map((i) => rows[i].start);
    const end = rows.at(-1).end;
    versions.push({
      code,
      clips,
      starts,
      end,
      voice: code === 'old' ? 'myra' : voices[codes.indexOf(code) - 1],
    });
    console.log(code, rows.length, '镜头', end, '秒');
  }
  const script = lines.map((l, i) => ({ title: roles[i], text: l.request.text }));
  const data = { versions, script };
  await writeFile(out + '/index.html', await template('grok.html', data));
}
