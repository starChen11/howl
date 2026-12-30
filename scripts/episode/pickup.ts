/** 仅补录已定稿的公开台词或揭晓后的发言。新录音试听通过后再写入剪辑单。 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { projectFilm, type Film } from '../../src/server/studio/film';
import { checkedJapanese } from '../../src/server/voice/dialogue';
import { castLine } from '../../src/server/voice/line';
import { synthesizeVoice, isVoiceTtsConfigured } from '../../src/server/voice/tts';
import { loadVoicePackFromEnv } from '../../src/server/voice/voice-pack';
import { phaseLabel } from '../../src/shared/phase-labels';
import { episodePaths } from './paths';

const { check, assets, filmPath } = episodePaths();
if (!process.argv.some((a) => a.startsWith('--episode='))) throw Error('必须指定集号');
const marker = z.uuid().parse(process.argv.find((a) => a.startsWith('--marker='))?.slice(9));
const film: Film = JSON.parse(await readFile(filmPath, 'utf8'));
const { cast, scenes } = projectFilm(film, 'audience', 'game');
const scene = [...scenes, ...projectFilm(film, 'audience', 'review').scenes].find(
  (s) => s.marker === marker,
);
const actor = cast.find((a) => a.seat === scene?.seat);
if (!scene?.seat || !actor || actor.model === '离线演示') throw Error('未找到本集可补录的正式发言');
if (actor.family) throw Error('该节目使用中文定选声线，不适用日语补录');
const day = [
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_PK',
  'DAY_SPEECH',
  'DAY_PK_SPEECH',
  'DAY_SHERIFF_FINAL_SPEECH',
  'DAY_LAST_WORDS',
];
const phase =
  scene.kind === 'acceptance'
    ? 'MVP_SPEECH'
    : scene.kind === 'speech'
      ? day.find((p) => phaseLabel(p) === scene.title)
      : 'POSTMORTEM';
if (!phase) throw Error('未能核对原发言阶段');
let input = '';
process.stdin.setEncoding('utf8');
for await (const text of process.stdin) input += text;
const ja = checkedJapanese(scene.text, input, scene.seat);
if (!ja) throw Error('日语没有通过本句校验，未发起配音');
if (!process.argv.includes('--record')) {
  console.log('通过校验，未发起配音', actor.seat, scene.title, scene.text);
  process.exit(0);
}
if (process.env.HOWL_FAKE_AI === '1' || !isVoiceTtsConfigured() || !loadVoicePackFromEnv().ok)
  throw Error('本机配音服务不可用');
const cue = castLine(actor.character, actor.seat, scene.text, phase);
// 句首的「1番に」曾被连读成「いさんに」。先核过数字，再给配音器假名读音。
const voice = await synthesizeVoice(
  {
    text: ja.replace(/^1番(?=に)/u, 'いちばん'),
    voiceId: cue.voiceId,
    instruction: cue.instruction,
  },
  { signal: new AbortController().signal },
);
if (!voice.ok) throw Error('未生成补录音频');
const clip = randomUUID();
await mkdir(check + 'editor/', { recursive: true });
await writeFile(assets + 'sound/' + clip + '.mp3', voice.audio, { flag: 'wx', mode: 0o600 });
await writeFile(check + 'editor/' + clip + '.json', JSON.stringify({ marker, clip }) + '\n', {
  flag: 'wx',
  mode: 0o600,
});
console.log('已单独保存，尚未采用', clip);
