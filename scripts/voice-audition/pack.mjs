import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { auditionOptions, CAST, LINES } from './cast.mjs';
import { FINALS_DIR, DIALOGUE, ORIGINAL, PICK } from './finals.mjs';
import { SUMIRE_DIR, TAKES_DIR } from './sumire.mjs';
import { ORIGINALS, ORIGINALS_DIR } from './originals.mjs';
import { prepareFinals, prepareOriginals, prepareSumire } from './mix.mjs';

const finals = process.argv.length === 3 && process.argv[2] === '--finals';
const refine = process.argv.length === 3 && process.argv[2] === '--sumire-takes';
const sumire = refine || (process.argv.length === 3 && process.argv[2] === '--sumire');
const originals = process.argv.length === 3 && process.argv[2] === '--originals';
const dialogue = originals || sumire;
const { japanese, groups, out } =
  finals || dialogue
    ? {
        japanese: true,
        groups: [],
        out: originals ? ORIGINALS_DIR : refine ? TAKES_DIR : sumire ? SUMIRE_DIR : FINALS_DIR,
      }
    : auditionOptions(process.argv.slice(2));
if (groups.length)
  throw new Error('打包仅支持可选参数 --ja、--finals、--sumire、--sumire-takes 或 --originals');

const read = (path) => readFileSync(path, 'utf8');
const asset = (path) => readFileSync('public/characters/' + path + '.webp').toString('base64');
const source = (filename) => read(new URL(filename, import.meta.url));
// 只导出完整组的公开标签和合成结果，绝不把配置、音色 ID 或整份响应写进页面。
function auditionVoices(name, presetName, a) {
  const labels = {
    A: '现用克隆',
    B: '预置 · ' + presetName,
    C: '火山 · 文字设计',
    D: 'GPT-Live · 文字设计',
    S: 'Sound · 预制配音',
  };
  const voices = {};
  for (const [id, label] of Object.entries(labels)) {
    const paths = LINES.map((_, s) => out + '/' + id + a + s + '.json');
    if (!paths.every(existsSync)) continue;
    const clips = paths.map((path) => {
      const { audio, firstMs, totalMs, format } = JSON.parse(read(path));
      if (typeof audio !== 'string' || !/^[a-z0-9+/]+=*$/i.test(audio))
        throw Error('无效录音 ' + path);
      return {
        url: 'data:audio/' + (format === 'wav' ? 'wav' : 'mpeg') + ';base64,' + audio,
        firstMs: Number.isInteger(firstMs) ? firstMs : null,
        totalMs: Number.isInteger(totalMs) ? totalMs : null,
      };
    });
    voices[id] = { label, clips };
  }
  if (Object.keys(voices).length < 2) throw Error(name + '需要至少两组完整样音');
  return voices;
}
function auditionData() {
  const refined = finals ? prepareFinals() : null;
  const cast = CAST.map(({ name, style, portrait, presetName }, a) => ({
    name,
    style,
    portrait: asset('portrait-' + portrait),
    avatar: asset('avatar-' + portrait),
    voices: refined ? refined[a] : auditionVoices(name, presetName, a),
  }));

  const data = { japanese, cast, lines: LINES.map(([tag, text]) => ({ tag, text })) };
  if (finals)
    data.dialogue = {
      turns: DIALOGUE.map(([actor, text]) => ({ actor, text })),
      original: ORIGINAL,
      pick: PICK,
    };
  return data;
}
function dialogueData() {
  const cast = CAST.map(({ name, portrait }) => ({ name, avatar: asset('avatar-' + portrait) }));
  if (originals)
    return {
      originals,
      cast,
      voices: ORIGINALS.map(({ name, portrait, slot }) => ({
        name,
        slot,
        portrait: asset('portrait-' + portrait),
        avatar: asset('avatar-' + portrait),
      })),
      scenes: prepareOriginals(),
    };
  return {
    ...prepareSumire(refine),
    cast,
    portrait: asset('portrait-' + CAST[2].portrait + '-smirk'),
  };
}
const data = dialogue ? dialogueData() : auditionData();
const html = source(dialogue ? 'sumire.html' : 'page.html')
  .replaceAll(
    '<!--SUMIRE-->',
    originals ? '六人原版选秀' : refine ? '堇雾 01 精修' : '堇雾专场选秀',
  )
  .replace('<!--ROUND-->', originals ? '原版初选' : refine ? '第四轮' : '第三轮')
  .replace(
    '<!--GUIDE-->',
    originals
      ? '点台词单听 · 六人对比听同一句'
      : refine
        ? '选 A–D，与原版逐句对照'
        : '点台词单听 · 四声对比听同一句',
  )
  .replace('<!--ALL-->', originals ? '六组连播' : refine ? '五组连播' : '四组连播')
  .replace('<!--TITLE-->', finals ? '日语精修选秀' : japanese ? '日语配音选秀' : '声音选秀')
  .replace('<!--HEADING-->', finals ? '日语精修选秀' : '声音选秀')
  .replace('<!--COMPARISON-->', japanese ? '日语配音 · 中文台词' : '同句对照')
  .replace('/*STYLE*/', () => source(dialogue ? 'sumire.css' : 'page.css'))
  .replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
  .replace('/*PLAYER*/', () =>
    dialogue
      ? source('sumire.js')
      : source('player.js') + (finals ? '\n' + source('dialogue.js') : ''),
  );
writeFileSync(out + '/index.html', html);
console.log(
  out + '/index.html',
  originals
    ? '六人原版 · 桃奈 T3 · 雪音 Y2 · 堇雾 C'
    : sumire
      ? (refine ? '堇雾 01 原版 + A–D' : '堇雾 4 条新声线') + ' · 桃奈 T3 · 雪音 Y2'
      : data.cast.map((p) => p.name + ' ' + Object.keys(p.voices).join('/')).join(' · '),
);
