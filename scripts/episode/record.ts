/** 只为明确指定的新项目制作一局。已存在的工作目录即使中途停止也不重开。 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { compatibleCatalog } from '../../src/server/llm/compatible';
import { LlmError } from '../../src/server/llm/client';
import { atomicJson, openJournal, saveSubtitleStage } from './journal';
import { configuredCast } from '../../src/shared/studio-cast';
import { CHARACTER_IDS } from '../../src/shared/characters';
import { StudioRequestSchema } from '../../src/shared/studio';
import { checkCast } from '../../src/server/studio/players';
import { initialProgress, produce } from '../../src/server/studio/production';
import type { Film } from '../../src/server/studio/film';
import { isVoiceTtsConfigured } from '../../src/server/voice/tts';
import { loadVoicePackFromEnv } from '../../src/server/voice/voice-pack';
import { episodeHistory } from './history';
import { episodePaths } from './paths';
import { wolfTeamSeed } from './wolf-team';

const { project, root, check, number, dest } = episodePaths();
const demo = process.argv.includes('--demo');
const plan = process.argv.includes('--plan');
const models = process.argv.includes('--models');
const resume = process.argv.includes('--resume');
const team = process.argv.filter((v) => v.startsWith('--wolves'));
if (team.length && (!models || team.length !== 1 || !team[0]?.startsWith('--wolves=')))
  throw Error('仅首次 --models 可指定一次 --wolves=GPT,Claude,Gemini，续录沿用原局');
if (
  !project ||
  [demo, plan, models, resume].filter(Boolean).length !== 1 ||
  !process.argv.some((v) => v.startsWith('--episode='))
)
  throw Error(
    '明确指定 --project=项目名 --episode=集号 和 --plan、--demo、--models 或 --resume 其中之一',
  );
if ((!resume && existsSync(check)) || existsSync(dest))
  throw Error('本集已有记录，请继续使用原局素材');
if (resume && !existsSync(check + 'recording.json')) throw Error('本集没有可续录的记录');
// 选角与开局分开。导出节目只使用公开选项，不写入密钥、路径或端点地址。
const castPath = root + 'episode-' + number + '-cast.json';
if (plan) {
  const catalog = compatibleCatalog();
  const options = catalog.published?.options ?? [];
  const indices = configuredCast(options);
  if (indices.length !== CHARACTER_IDS.length)
    throw Error('自定义阵容需要九款已配置且不重复的模型');
  const cast = Object.fromEntries(CHARACTER_IDS.map((id, i) => [id, options[indices[i] ?? -1]]));
  const source = StudioRequestSchema.shape.source.parse({ kind: 'models', cast, voice: false });
  await mkdir(root, { recursive: true });
  await writeFile(castPath, JSON.stringify({ mode: 'slaughter-side', source }, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('已生成字幕版选角单，未请求模型或配音', castPath);
  process.exit(0);
}
const input = demo
  ? { mode: 'slaughter-side', source: { kind: 'demo' } }
  : JSON.parse(await readFile(castPath, 'utf8'));
const request = StudioRequestSchema.parse({ ...input, id: randomUUID() });
if (!demo && (request.source.kind !== 'models' || request.source.previewFirst))
  throw Error('请在选角单指定九款模型。分段配音请使用剧场');
const invalid = await checkCast(
  request,
  request.source.kind === 'models' &&
    request.source.voice &&
    isVoiceTtsConfigured() &&
    loadVoicePackFromEnv().ok,
);
if (invalid) throw Error(invalid.message);
const themeSeed = team[0] ? wolfTeamSeed(request, team[0].slice('--wolves='.length)) : undefined;
await mkdir(root, { recursive: true });
const history = demo || resume ? [] : await episodeHistory(root, number);
if (!resume) {
  await mkdir(check);
  await mkdir(check + 'sound');
}
const session = demo ? undefined : openJournal(check, request, resume, history, themeSeed);
const progress = session?.progress ?? initialProgress(request);
const abort = new AbortController();
process.once('SIGINT', () => abort.abort());
const saveProgress = () => {
  session?.journal.sync();
  atomicJson(check + 'progress.json', progress);
};
const save = async (film: Film) => {
  if (session) saveSubtitleStage(check + 'film.json', film);
  else atomicJson(check + 'film.json', film);
  saveProgress();
};
let recording: Film | undefined;
try {
  saveProgress();
  const film = await produce(session?.request ?? request, {
    ...(session ? { journal: session.journal } : {}),
    history: session?.history ?? history,
    progress,
    signal: abort.signal,
    saveGame: save,
    prepare: async ({ film }) => {
      recording = film;
      await save(film);
    },
    saveAudio: async (id, data) =>
      writeFile(check + 'sound/' + id + '.mp3', data, { flag: 'wx', mode: 0o600 }),
    linked: async () => {
      if (recording) await save(recording);
    },
  });
  await save(film);
  progress.status = 'ready';
  progress.stage = progress.missing
    ? '有待核对的无声镜头'
    : progress.voiced
      ? '已完成'
      : '已完成字幕版';
  if (progress.sharedGames)
    console.log('参赛选手可提起的往期共同经历来自', progress.sharedGames, '场对局');
  console.log(
    '已录制',
    project,
    number,
    progress.calls,
    '次模型请求，',
    progress.recordings,
    '条录音，缺失',
    progress.missing,
  );
} catch (error) {
  progress.status = abort.signal.aborted ? 'cancelled' : 'failed';
  console.error(
    '录制中断',
    progress.stage,
    progress.calls,
    '次模型请求，已保存阶段留在制作目录',
    error instanceof LlmError ? error.code : '未通过录制检查',
  );
  process.exitCode = 1;
} finally {
  try {
    saveProgress();
  } finally {
    session?.close();
  }
}
