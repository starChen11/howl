// 离线装片。只读取 02 与同一句的火山缓存。每个版本除 Grok 七句外共享实机镜头和音乐。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { wave } from '../../../src/client/voice-audio.ts';
import { dest } from './casting.mjs';
import { grokLines } from './grok.mjs';
import { match } from './grok-master.mjs';
import { colorTake, options, prepareTake, readings } from './grok-colors.mjs';
import { tone } from './grok-spectrum.mjs';
import {
  clipsFor,
  decode,
  quickListen,
  roles,
  saveCut,
  saveStills,
  waveform,
} from './pack-grok.mjs';
import { page } from './screen.mjs';

const folder = '/grok-timbre';
const out = dest + folder;
// 锁定主创听过的成品 WAV，包含字间停顿和原补录剪点。
const originals = [
  'f076fe03aeb9fde0',
  '1beb7c35d3b6eda8',
  'a854f518af936511',
  'c67aaeaa50655a70',
  '35105029cfb6e0d9',
  '68b9da9f14b14d6a',
  'e45c9de25cab5dc8',
];

async function lineVersions(tab, line, i) {
  const wav = await readFile(dest + '/grok-natural/audio/02-' + i + '.wav');
  if (!createHash('sha256').update(wav).digest('hex').startsWith(originals[i]))
    throw Error('请核对 02 基准录音，第 ' + (i + 1) + ' 句');
  const x = Float32Array.from(
    new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2),
    (y) => y / 32768,
  );
  const cue = line.edit.patches[0]?.[0] ?? 1.17;
  const takes = {};
  for (const reading of readings) {
    const raw = await decode(tab, colorTake(line, reading));
    takes[reading.code] = prepareTake(raw, reading, i);
  }
  const parts = {};
  for (const profile of options) {
    const { code, source } = profile;
    if (code === '02') {
      parts[code] = { wav, cue };
      continue;
    }
    const take = takes[code];
    const samples = take
      ? take.samples.slice()
      : tone(x, profile, source ? takes[source].samples : undefined);
    if (!take && samples.length !== x.length) throw Error('Grok 02 的时长改变了');
    const pcm = match(samples, x, samples.length / x.length);
    parts[code] = { wav: Buffer.from(await wave(pcm).arrayBuffer()), cue: take?.cue ?? cue };
  }
  return parts;
}

export async function packTimbre(tab, files, film) {
  const lines = grokLines(film);
  const { cast } = film;
  const { sceneList, indices, chapters } = clipsFor(film, files, lines);
  await mkdir(out + '/audio', { recursive: true });
  await saveStills(tab, cast, sceneList, indices, out);
  const versions = options.map(({ code, title, group, note, source }) => ({
    code,
    title,
    group,
    note,
    source,
    clips: [],
  }));
  for (const [i, line] of lines.entries()) {
    const parts = await lineVersions(tab, line, i);
    for (const { code, clips } of versions) {
      const { wav, cue } = parts[code];
      const file = 'audio/' + code + '-' + i + '.wav';
      const path = folder + '/' + file;
      await writeFile(dest + path, wav);
      files.set(path, dest + path);
      clips.push({
        file,
        seconds: (wav.length - 44) / wav.readUInt32LE(28),
        cue,
        peaks: waveform(wav),
      });
    }
    const listen = (name, codes) =>
      quickListen(
        out,
        codes.map((c) => parts[c].wav),
        name,
      );
    if (i === 6) {
      await listen('first-02-04-05-07', ['02', '04', '05', '07']);
      await listen('pair-02-07-06', ['02', '07', '06']);
      await listen('tour-02-07-16-20-13', ['02', '07', '16', '20', '13']);
      await listen(
        'all',
        versions.map((v) => v.code),
      );
    }
    if (i === 1) await listen('cat-02-16-20-13', ['02', '16', '20', '13']);
    console.log(roles[i], versions.length, '版已就绪');
  }
  for (const v of versions) {
    const shots = sceneList.map((s) => ({ ...s }));
    indices.forEach((k, i) => {
      shots[k].clip = folder + '/' + v.clips[i].file;
    });
    const rows = await saveCut(tab, cast, shots, out, v.code);
    v.starts = chapters.map((j) => rows[j].start);
    v.end = rows.at(-1).end;
    v.positions = [...rows.map((r) => r.start), v.end];
    console.log(v.code, rows.length, '镜头', v.end, '秒');
  }
  const script = lines.map((l, i) => ({ title: roles[i], text: l.request.text, shot: indices[i] }));
  await writeFile(
    out + '/index.html',
    await page('grok-timbre.html', { versions, script, chapters }),
  );
}
