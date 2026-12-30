// 只读本片缓存。试音使用独立目录，保留正式样片和录音，不改定选。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { casting, dest } from './casting.mjs';
import { initialTakes } from '../../voice-audition/families/final.mjs';
import { wave } from '../../../src/client/voice-audio.ts';
import { grokLines } from './grok.mjs';
import { naturalGrok, polishGrok } from './grok-master.mjs';
import { naturalTake } from './grok-takes.mjs';
import { montage } from './edit.mjs';
import { page as template } from './screen.mjs';

export const roles = [
  '竞选 · 接茬',
  '质疑 · 小猫',
  '归票 · 猫爬架',
  '试探 · 那把枪',
  '决断 · 出九号',
  '复盘 · 认错',
  '反问 · 教教我',
];

// 每句按实际单声道 PCM 取峰值。方便对照“烫嘴”和反问之间的气口。
export function waveform(wav) {
  const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
  const peaks = Array(50).fill(0);
  for (let i = 0; i < samples.length; i++) {
    const k = Math.floor((i * peaks.length) / samples.length);
    peaks[k] = Math.max(peaks[k], Math.abs(samples[i]));
  }
  return peaks.map((p) => Math.round(32 * Math.sqrt(p / 32768)));
}

export async function decode(tab, job) {
  const { audio } = JSON.parse(await readFile(job.path, 'utf8'));
  const bytes = await tab.evaluate(async (b64) => {
    const ctx = new OfflineAudioContext(1, 1, 24000);
    const input = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const frame = await ctx.decodeAudioData(input.buffer);
    const floatBytes = new Uint8Array(frame.getChannelData(0).buffer);
    let str = '';
    for (let i = 0; i < floatBytes.length; i += 16000)
      str += String.fromCharCode(...floatBytes.subarray(i, i + 16000));
    return btoa(str);
  }, audio);
  const raw = Buffer.from(bytes, 'base64');
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

// 顺序与页面相同，每次切换空 450 ms。
export async function quickListen(out, parts, name) {
  const gap = Buffer.alloc(Math.round(parts[0].readUInt32LE(28) * 0.45));
  const wav = Buffer.concat([parts[0], ...parts.slice(1).flatMap((p) => [gap, p.subarray(44)])]);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  await writeFile(out + '/' + name + '.wav', wav);
}

export function clipsFor(film, files, lines) {
  for (const { seat, request, id } of casting(film, initialTakes)) {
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

export async function saveStills(tab, cast, sceneList, indices, out) {
  const { stills } = await tab.evaluate(
    ([data, ix]) => globalThis.Pilot.proof(data, ix),
    [{ cast, shots: sceneList }, indices],
  );
  for (const [i, index] of indices.entries())
    await writeFile(out + '/line-' + i + '.jpg', Buffer.from(stills[index], 'base64'));
}

export async function saveCut(tab, cast, shots, out, code) {
  const [download, { rows }] = await Promise.all([
    tab.waitForEvent('download', { timeout: 180000 }),
    tab.evaluate((data) => globalThis.Pilot.encode(data), { cast, shots }),
  ]);
  await download.saveAs(out + '/' + code + '.mp4');
  return rows;
}

export async function packGrok(tab, files, film, natural) {
  const folder = natural ? '/grok-natural' : '/grok-clarity';
  const out = dest + folder;
  const codes = natural ? ['02', '03'] : ['old', '01', '02'];
  const { cast } = film;
  const lines = grokLines(film);
  const { sceneList, indices, chapters } = clipsFor(film, files, lines);
  await mkdir(out + '/audio', { recursive: true });
  await saveStills(tab, cast, sceneList, indices, out);
  const options = codes.map((code) => ({
    code,
    shots: sceneList.map((s) => ({ ...s })),
    clips: [],
  }));
  for (const [i, line] of lines.entries()) {
    const clip = sceneList[indices[i]].clip;
    const original = await readFile(dest + clip);
    if (
      original.readUInt32LE(24) !== 24000 ||
      original.readUInt16LE(22) !== 1 ||
      original.readUInt16LE(34) !== 16
    )
      throw Error('本片基准需要 24 kHz 单声道 16 位干声');
    const pcm = Float32Array.from(
      new Int16Array(original.buffer, original.byteOffset + 44, (original.length - 44) / 2),
      (x) => x / 32768,
    );
    const source = await decode(tab, line);
    const pickup = line.pickup ? await decode(tab, line.pickup) : null;
    const [first, second] = polishGrok(line, pcm, source, pickup);
    const parts = [];
    const encode = async (pcm) => Buffer.from(await wave(pcm).arrayBuffer());
    let cues;
    if (natural) {
      const take = naturalTake(line, i);
      const raw = take.source === line.pickup ? pickup : await decode(tab, take.source);
      parts.push(await encode(second), await encode(naturalGrok(raw, second, take.edit)));
      // 02 的「猫爬架」没有换过录音，另标出「要是冤枉了她」前的气口。
      cues = [line.edit.patches[0]?.[0] ?? 1.17, take.edit.cue / 1000];
    } else parts.push(original, await encode(first), await encode(second));
    for (const [n, { code, shots, clips }] of options.entries()) {
      const wav = parts[n];
      if (code !== '03' && wav.length !== original.length) throw Error('Grok 试听长度与原版不符');
      let file = '..' + clip;
      if (code !== 'old') {
        file = 'audio/' + code + '-' + i + '.wav';
        const path = folder + '/' + file;
        await writeFile(dest + path, wav);
        files.set(path, dest + path);
        shots[indices[i]].clip = path;
      }
      clips.push({
        file,
        seconds: (wav.length - 44) / wav.readUInt32LE(28),
        cue: cues?.[n],
        peaks: waveform(wav),
      });
    }
    if (i === 1 || i === 6) await quickListen(out, parts, 'line-' + i);
  }
  console.log('七句已备好，共', options.length * lines.length, '条干声');
  const versions = [];
  for (const { code, clips, shots } of options) {
    const rows = await saveCut(tab, cast, shots, out, code);
    const starts = chapters.map((i) => rows[i].start);
    const end = rows.at(-1).end;
    const positions = natural ? [...rows.map((r) => r.start), end] : undefined;
    versions.push({ code, clips, starts, end, positions });
    console.log(code, rows.length, '镜头', end, '秒');
  }
  const script = lines.map((l, i) => ({
    title: roles[i],
    text: l.request.text,
    patches: l.edit.patches.map(([from, to]) => [from, to]),
  }));
  const data = { versions, script, natural };
  await writeFile(out + '/index.html', await template('grok.html', data));
}
