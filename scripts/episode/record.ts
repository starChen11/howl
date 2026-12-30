/** 只为明确指定的新项目制作一局。已存在的工作目录即使中途停止也不重开。 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { StudioRequestSchema } from '../../src/shared/studio';
import { checkCast } from '../../src/server/studio/players';
import { initialProgress, produce } from '../../src/server/studio/production';
import type { Film } from '../../src/server/studio/film';
import { isVoiceTtsConfigured } from '../../src/server/voice/tts';
import { loadVoicePackFromEnv } from '../../src/server/voice/voice-pack';
import { episodePaths } from './paths';

const { project, root, check, number, dest } = episodePaths();
const demo = process.argv.includes('--demo');
if (
  !project ||
  demo === process.argv.includes('--models') ||
  !process.argv.some((v) => v.startsWith('--episode='))
)
  throw Error('明确指定 --project=项目名 --episode=集号 和 --demo 或 --models');
if (existsSync(check) || existsSync(dest)) throw Error('本集已有记录，请继续使用原局素材');
const input = demo
  ? { mode: 'slaughter-side', source: { kind: 'demo' } }
  : JSON.parse(await readFile(root + 'episode-' + number + '-cast.json', 'utf8'));
const request = StudioRequestSchema.parse({ ...input, id: randomUUID() });
if (
  !demo &&
  (request.source.kind !== 'models' || !request.source.voice || request.source.previewFirst)
)
  throw Error('命令行真实制作用九款指定模型并同时配音，分段配音请使用剧场');
const invalid = await checkCast(
  request,
  !demo && isVoiceTtsConfigured() && loadVoicePackFromEnv().ok,
);
if (invalid) throw Error(invalid.message);
await mkdir(root, { recursive: true });
await mkdir(check);
await mkdir(check + 'sound');
const progress = initialProgress(request);
const abort = new AbortController();
process.once('SIGINT', () => abort.abort());
const saveProgress = () =>
  writeFile(check + 'progress.json', JSON.stringify(progress, null, 2) + '\n');
const save = async (film: Film) => {
  await writeFile(check + 'film.json', JSON.stringify(film) + '\n', { mode: 0o600 });
  await saveProgress();
};
let recording: Film | undefined;
await saveProgress();
try {
  const film = await produce(request, {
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
  progress.stage = progress.missing ? '有待核对的无声镜头' : '已完成';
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
} catch {
  progress.status = abort.signal.aborted ? 'cancelled' : 'failed';
  console.error('录制中断', progress.stage, progress.calls, '次模型请求，已保存阶段留在制作目录');
  process.exitCode = 1;
} finally {
  await saveProgress();
}
