import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { auditionOptions, CAST, LINES } from './cast.mjs';
import { FINALS_DIR, DIALOGUE, ORIGINAL, PICK } from './finals.mjs';
import { SUMIRE_DIR, TAKES_DIR } from './sumire.mjs';
import { ORIGINALS, ORIGINALS_DIR } from './originals.mjs';
import { RECAST, RECAST_DIR } from './recast.mjs';
import { REFINEMENTS, REFINEMENTS_DIR } from './refinements.mjs';
import { TEMPO, TEMPO_DIR } from './tempo.mjs';
import { DUO, DUO_DIR } from './duo.mjs';
import { YUZU, YUZU_DIR } from './yuzu.mjs';
import { ENSEMBLE, ENSEMBLE_DIR, TURNS } from './ensemble.mjs';
import { prepareEnsemble, prepareFinals, prepareOriginals, prepareSumire } from './mix.mjs';

const rounds = new Map([
  ['--finals', FINALS_DIR],
  ['--sumire', SUMIRE_DIR],
  ['--sumire-takes', TAKES_DIR],
  ['--originals', ORIGINALS_DIR],
  ['--recast', RECAST_DIR],
  ['--refinements', REFINEMENTS_DIR],
  ['--tempo', TEMPO_DIR],
  ['--duo', DUO_DIR],
  ['--yuzu', YUZU_DIR],
  ['--ensemble', ENSEMBLE_DIR],
]);
const round = process.argv.length === 3 && rounds.get(process.argv[2]);
const finals = round === FINALS_DIR;
const refine = round === TAKES_DIR;
const originals = round === ORIGINALS_DIR;
const refinements = round === REFINEMENTS_DIR;
const tempo = round === TEMPO_DIR;
const duo = round === DUO_DIR;
const ensemble = round === ENSEMBLE_DIR;
const casts = new Map([
  [ORIGINALS_DIR, ORIGINALS],
  [RECAST_DIR, RECAST],
  [REFINEMENTS_DIR, REFINEMENTS],
  [TEMPO_DIR, TEMPO],
  [DUO_DIR, DUO],
  [YUZU_DIR, YUZU],
]);
const dialogue = round && !finals;
const { japanese, groups, out } = round
  ? { japanese: true, groups: [], out: round }
  : auditionOptions(process.argv.slice(2));
if (groups.length) throw new Error('打包仅支持可选参数 --ja、' + [...rounds.keys()].join('、'));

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
  if (ensemble) {
    return {
      voices: ENSEMBLE.map(({ name, portrait, label }) => ({
        name,
        label,
        portrait: asset('portrait-' + portrait),
        avatar: asset('avatar-' + portrait),
      })),
      lines: TURNS.map(([seat, text]) => ({ seat, text })),
      tracks: prepareEnsemble(),
    };
  }
  const cast = CAST.map(({ name, portrait }) => ({ name, avatar: asset('avatar-' + portrait) }));
  if (casts.has(round)) {
    const people = ORIGINALS.map(({ name, portrait, slot }) => ({
      name,
      slot: originals ? slot : undefined,
      portrait: asset('portrait-' + portrait),
      avatar: asset('avatar-' + portrait),
    }));
    const candidates = casts.get(round);
    const scenes = prepareOriginals(round, candidates);
    if (originals) return { originals, cast, voices: people, scenes };
    return {
      recast: people,
      refinements: refinements || undefined,
      tempo: tempo || undefined,
      duo: duo || undefined,
      yuzu: round === YUZU_DIR || undefined,
      cast,
      scenes,
      voices: candidates.map(({ name, label, style, preset, base, locked, clean }) => ({
        role: people.findIndex((p) => p.name === name),
        label,
        base,
        locked,
        processing: (base && clean) || undefined,
        style,
        source: preset ?? (base ? '克隆声降噪' : '青岚原声'),
      })),
    };
  }
  return {
    ...prepareSumire(refine),
    cast,
    portrait: asset('portrait-' + CAST[2].portrait + '-smirk'),
  };
}
const data = dialogue ? dialogueData() : auditionData();
const labels = new Map([
  [SUMIRE_DIR, ['堇雾专场选秀', '第三轮', '点台词单听 · 四声对比听同一句', '四组连播']],
  [TAKES_DIR, ['堇雾 01 精修', '第四轮', '选 A–D，与原版逐句对照', '五组连播']],
  [ORIGINALS_DIR, ['六人原版选秀', '原版初选', '点台词单听 · 六人对比听同一句', '六组连播']],
  [RECAST_DIR, ['六人声线复选', '声线复选', '点台词单听 · 对比同一角色的版本', '版本连播']],
  [REFINEMENTS_DIR, ['五人声线精修', '声线精修', '点台词单听 · 日语配音', '四版连播']],
  [TEMPO_DIR, ['三人声线精修', '声线精修', '点台词单听 · 箭头对照基准', '版本连播']],
  [DUO_DIR, ['双人声线精修', '声线精修', '点台词单听 · 箭头对照原版', '五版连播']],
  [YUZU_DIR, ['柚希短句专场', '短句精修', '点台词单听 · 箭头对照原版', '五版连播']],
]);
const [title, badge, guide, playAll] = labels.get(out) ?? [];
const template = ensemble ? 'ensemble' : dialogue ? 'sumire' : 'page';
const html = source(template + '.html')
  .replaceAll('<!--SUMIRE-->', title)
  .replace('<!--ROUND-->', badge)
  .replace('<!--GUIDE-->', guide)
  .replace('<!--ALL-->', playAll)
  .replace('<!--TITLE-->', finals ? '日语精修选秀' : japanese ? '日语配音选秀' : '声音选秀')
  .replace('<!--HEADING-->', finals ? '日语精修选秀' : '声音选秀')
  .replace('<!--COMPARISON-->', japanese ? '日语配音 · 中文台词' : '同句对照')
  .replace('/*STYLE*/', () => source(template + '.css'))
  .replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
  .replace('/*PLAYER*/', () =>
    dialogue
      ? source(template + '.js')
      : source('player.js') + (finals ? '\n' + source('dialogue.js') : ''),
  );
writeFileSync(out + '/index.html', html);
console.log(
  out + '/index.html',
  ensemble
    ? '九人定稿 · 中日双语 · ' + data.lines.length + ' 句'
    : dialogue
      ? title +
        ' · ' +
        data.voices.length +
        ' 版' +
        (casts.has(round) ? ' · 桃奈 T3 · 雪音 Y2 · 堇雾 C' : ' · 桃奈 T3 · 雪音 Y2')
      : data.cast.map((p) => p.name + ' ' + Object.keys(p.voices).join('/')).join(' · '),
);
