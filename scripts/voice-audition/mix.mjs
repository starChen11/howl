import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { LINES } from './cast.mjs';
import { FINALS_DIR, VERSIONS, ORIGINAL, PICK, DIALOGUE, originalClip } from './finals.mjs';
import { SUMIRE_DIR, TAKES_DIR, SCENES, VOICES, TAKES, takePath } from './sumire.mjs';
import { GUEST, ORIGINALS, ORIGINALS_DIR, originalPath } from './originals.mjs';
import { recastPath } from './recast.mjs';
import { TEMPO_DIR } from './tempo.mjs';
import { DUO_DIR } from './duo.mjs';
import { YUZU_DIR } from './yuzu.mjs';
import { ENSEMBLE, ENSEMBLE_DIR, LANGUAGES, TURNS, ensemblePath } from './ensemble.mjs';

const rate = 24000;
const frame = rate / 100;
const notes = {
  T0: '上轮克隆原声',
  T1: '本音 · 语速 +4%',
  T2: '音高 +1 · 轻扬尾音',
  T3: '音高 +2 · 语速 +2%',
  Y1: '上轮预置原声',
  Y2: '语速 +6% · 缩短长停顿',
  J0: '上轮克隆原声',
  J1: '保留更多气声',
  J2: '加强低频与底噪抑制',
};
// 给频域降噪留出尾部缓冲，再按原长裁掉补的静音。
const filters = {
  Y2: 'atempo=1.06',
  // 青岚的克隆声有持续低频风声。先削低频，再在停顿处衰减噪声，保留轻笑和气口。
  qinglan:
    'highpass=f=205,highpass=f=190,agate=threshold=0.045:ratio=3:range=0.03:attack=2:release=55,apad=pad_len=4800,afftdn=nr=16:nf=-28:tn=1,agate=threshold=0.020:ratio=2.2:range=0.08:attack=2:release=72',
  J1: 'volume=-4dB,highpass=f=115,apad=pad_len=4800,afftdn=nr=8:nf=-31:tn=0,agate=threshold=0.012:ratio=1.6:range=0.5:attack=4:release=120',
  J2: 'volume=-4dB,highpass=f=170,apad=pad_len=4800,afftdn=nr=16:nf=-28:tn=0,agate=threshold=0.017:ratio=2:range=0.28:attack=3:release=130',
};

function ffmpeg(input, format, args) {
  const p = spawnSync(
    process.env.HOWL_FFMPEG || 'ffmpeg',
    ['-v', 'error', '-f', format, '-i', 'pipe:0', ...args, 'pipe:1'],
    { input, windowsHide: true, maxBuffer: 4194304 },
  );
  if (p.error) throw p.error;
  if (p.status || !p.stdout.length) throw Error('音频处理失败 ' + p.stderr.toString());
  return p.stdout;
}
function decode(input, filter = 'anull', format = 'mp3') {
  const pcm = ffmpeg(input, format, [
    '-af',
    filter,
    '-ar',
    String(rate),
    '-ac',
    '1',
    '-f',
    's16le',
  ]);
  return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
}
function wav(samples) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(samples.byteLength + 36, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([h, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]);
}
const energy = (x) => x.reduce((sum, v) => sum + v * v, 0) / x.length;

// 只剪句中连续安静的中段，保留起音、呼吸和收尾。双人新录音单独限制长停顿。
function tighten(x, gapMs) {
  const limit = gapMs ? (gapMs / 10) * frame : 32 * frame;
  let quiet = 0,
    from = 0,
    written = 0;
  for (let i = 0; i < x.length; i += frame) {
    if (energy(x.subarray(i, i + frame)) < 100 ** 2) {
      quiet += frame;
      continue;
    }
    if (quiet > limit && i > quiet) {
      const cut = gapMs ? quiet - limit : Math.min(30 * frame, Math.round(quiet * 0.35));
      const at = i - Math.round((quiet + cut) / 2);
      x.copyWithin(written, from, at);
      written += at - from;
      from = at + cut;
    }
    quiet = 0;
  }
  x.copyWithin(written, from);
  return x.subarray(0, written + x.length - from);
}
function render(path, id, turn, compact = false, gapMs) {
  const { audio } = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof audio !== 'string' || !/^[a-z0-9+/]+=*$/i.test(audio)) throw Error('无效录音 ' + path);
  if (!turn && !filters[id]) return 'data:audio/mpeg;base64,' + audio;
  const mp3 = Buffer.from(audio, 'base64');
  let pcm = decode(mp3, filters[id]);
  if (id === 'J1' || id === 'J2' || id === 'qinglan') pcm = pcm.subarray(0, decode(mp3).length);
  if (id === 'Y2' || compact) pcm = tighten(pcm, gapMs);
  return turn ? balance(pcm) : url(pcm);
}
const url = (pcm) => 'data:audio/wav;base64,' + wav(pcm).toString('base64');

// 对话在有声帧上匹配均方根电平，避免雪音的长停顿影响音量。
function balance(pcm) {
  let sum = 0,
    frames = 0;
  for (let i = 0; i < pcm.length; i += frame) {
    const e = energy(pcm.subarray(i, i + frame));
    if (e > 300 ** 2) {
      sum += e;
      frames++;
    }
  }
  if (!frames) throw Error('对话录音静音');
  const peak = pcm.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
  const gain = Math.min(3000 / Math.sqrt(sum / frames), 29000 / peak);
  return pcm.map((v) => Math.round(v * gain));
}

function joinAudio(parts, pause = 15 * frame) {
  const mix = new Int16Array(parts.reduce((n, x) => n + x.length, 0) + (parts.length - 1) * pause);
  let offset = 0;
  for (const x of parts) {
    mix.set(x, offset);
    offset += x.length + pause;
  }
  return mix;
}

function writeMix(path, mix) {
  const bytes = wav(mix);
  writeFileSync(path + '.wav', bytes);
  writeFileSync(
    path + '.mp3',
    ffmpeg(bytes, 'wav', ['-codec:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3']),
  );
  return bytes;
}

// 只渲染一次。播放器、整段导出和逐句对比使用同一批响度匹配后的录音。
export function prepareEnsemble() {
  const clips = TURNS.map(([seat], i) => {
    const v = ENSEMBLE[seat - 1];
    return LANGUAGES.map((lang) => ({
      lang,
      i,
      pcm: render(ensemblePath(lang, i), v.label, true, v.compact ?? true, v.gapMs),
    }));
  });
  function track(name, parts, gap) {
    let offset = 0;
    const cues = parts.map(({ lang, i, pcm }) => {
      const start = offset / rate;
      offset += pcm.length + gap;
      return { lang, i, start };
    });
    const mix = joinAudio(
      parts.map((p) => p.pcm),
      gap,
    );
    const wav = writeMix(ENSEMBLE_DIR + '/Howl-' + name, mix);
    return {
      cues,
      duration: mix.length / rate,
      url: 'data:audio/wav;base64,' + wav.toString('base64'),
    };
  }
  return {
    zh: track(
      'ZH',
      clips.map(([zh]) => zh),
      15 * frame,
    ),
    ja: track(
      'JA',
      clips.map(([, ja]) => ja),
      15 * frame,
    ),
    pair: track('ZH-JA', clips.flat(), 45 * frame),
  };
}

export function prepareFinals() {
  const turns = {};
  const voices = VERSIONS.map((versions, a) => {
    const group = {};
    for (const [id, name] of Object.entries(versions)) {
      const source = filters[id] ? ORIGINAL[a] : id;
      const clips = LINES.map((_, i) => ({
        url: render(
          source === ORIGINAL[a]
            ? originalClip(a, i)
            : FINALS_DIR + '/' + source + '-' + i + '.json',
          id,
          false,
        ),
      }));
      const lines = {};
      turns[id] = {};
      for (const [i, [actor]] of DIALOGUE.entries()) {
        if (actor !== a) continue;
        const pcm = render(FINALS_DIR + '/' + source + '-d' + i + '.json', id, true);
        turns[id][i] = pcm;
        lines[i] = url(pcm);
      }
      group[id] = { label: id + ' · ' + name, note: notes[id], clips, turns: lines };
    }
    return group;
  });
  for (const [ids, name] of [
    [ORIGINAL, 'original'],
    [PICK, 'dialogue'],
  ]) {
    writeMix(
      FINALS_DIR + '/Howl-JA-' + name,
      joinAudio(DIALOGUE.map(([a], i) => turns[ids[a]][i])),
    );
  }
  return voices;
}

export function prepareSumire(refine = false) {
  const candidates = refine ? TAKES : VOICES;
  // 桃奈和雪音每句只渲染一次。页面与整段导出共用完全相同的 PCM。
  const takes = SCENES.map(({ turns }, s) =>
    turns.map(([actor], i) =>
      actor === 2
        ? candidates.map((v) => render(takePath(s, i, v), v.voice, true, v.compact))
        : [render(takePath(s, i), actor === 0 ? 'T3' : 'Y2', true)],
    ),
  );
  return {
    voices: candidates.map(({ name, preset, take }) => ({ name, preset, take })),
    scenes: exportDialogue(takes, candidates, refine ? TAKES_DIR : SUMIRE_DIR, 1),
  };
}

export function prepareOriginals(dir, candidates) {
  const before = [];
  const control = candidates.find((v) => v.base && v.clean);
  const takes = SCENES.map(({ turns }, s) =>
    turns.map(([actor], i) => {
      if (actor !== GUEST[s]) return [render(originalPath(s, i), ['T3', 'Y2', 'C'][actor], true)];
      if (dir === ORIGINALS_DIR)
        return ORIGINALS.map(({ slot }) => render(originalPath(s, i, slot), null, true));
      // 每幕首句用同一次合成对照后期前后。未处理版只匹配音量。
      if (control && !before[s]) before[s] = render(recastPath(control, s, i), null, true);
      const clips = [];
      for (const v of candidates) {
        if (v.tempo) {
          // 对已定好停顿、已匹配响度的 A 原样变速，不再重合成或剪停顿。
          const original = clips[candidates.indexOf(v.original)];
          clips.push(decode(wav(original), 'atempo=' + v.tempo, 'wav'));
        } else {
          clips.push(
            render(
              recastPath(v, s, i),
              v.clean ? 'qinglan' : null,
              true,
              v.compact ?? !v.reuse,
              v.gapMs,
            ),
          );
        }
      }
      return clips;
    }),
  );
  const scenes = exportDialogue(takes, candidates, dir, 0);
  if (control) {
    before.forEach((pcm, s) => {
      scenes[s].before = url(pcm);
    });
    const after = takes[0][1][candidates.indexOf(control)];
    writeMix(
      dir + '/Howl-JA-' + recastNumber(control.name) + '-processing',
      joinAudio([before[0], after], 45 * frame),
    );
  }
  return scenes;
}

function exportDialogue(takes, candidates, dir, excerpt) {
  const base = dir + '/Howl-JA-';
  for (const [n, candidate] of candidates.entries()) {
    const scenes = takes.map((turns) =>
      joinAudio(turns.map((clips) => (clips.length === 1 ? clips[0] : clips[n]))),
    );
    const suffix = candidate.label
      ? recastNumber(candidate.name) +
        '-' +
        (candidate.reuse && !candidate.clean ? 'original' : candidate.label)
      : (candidate.take ?? String(n + 1).padStart(2, '0'));
    writeMix(base + suffix, joinAudio(scenes, 100 * frame));
  }
  // 短版保留桃奈和雪音的上下句，中间按页面顺序播放候选的同一句反问。
  const [opening, replies, response] = takes[excerpt];
  const shortMix = (middle) => joinAudio([opening[0], middle, response[0]]);
  if (candidates[0].label) {
    const groups = ORIGINALS.filter(
      ({ name }) => !candidates.some((v) => v.name === name && v.locked),
    ).map(({ name }) => {
      const compare = (clips) =>
        joinAudio(
          clips.filter((_, n) => candidates[n].name === name),
          45 * frame,
        );
      const prefix = base + recastNumber(name);
      const group = compare(replies);
      writeMix(prefix + '-compare', shortMix(group));
      // 单独听完整的追问，方便判断提速后的节奏和薄荷的长句断句。
      if (dir === TEMPO_DIR || dir === DUO_DIR || dir === YUZU_DIR)
        writeMix(prefix + '-question', compare(takes[1][2]));
      return group;
    });
    writeMix(base + 'compare', shortMix(joinAudio(groups, 95 * frame)));
  } else writeMix(base + 'compare', shortMix(joinAudio(replies, 45 * frame)));
  return SCENES.map(({ title, tag, turns }, s) => ({
    title,
    tag,
    turns: turns.map(([actor, text], i) => ({
      actor,
      text,
      clips: takes[s][i].map((pcm) => ({ url: url(pcm), duration: pcm.length / rate })),
    })),
  }));
}

function recastNumber(name) {
  return String(1 + ORIGINALS.findIndex((v) => v.name === name)).padStart(2, '0');
}
