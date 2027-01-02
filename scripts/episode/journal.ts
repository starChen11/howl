import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  StudioProgressSchema,
  StudioRequestSchema,
  type StudioRequest,
} from '../../src/shared/studio';
import { HistorySchema, type History } from '../../src/server/studio/memory';
import { initialProgress } from '../../src/server/studio/production';
import type { RecordingJournal } from '../../src/server/studio/journal';
import type { Film } from '../../src/server/studio/film';

const schema = z.object({
  version: z.literal(1),
  request: StudioRequestSchema,
  progress: StudioProgressSchema,
  gameId: z.uuid(),
  seed: z.number().int().positive(),
  history: HistorySchema.optional(),
  entries: z.array(z.tuple([z.string(), z.json()])),
});

export function atomicJson(path: string, data: unknown) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 });
  // Windows 上同步目录可能短暂占用旧文件。只重试同一份落盘数据，不重做模型决策。
  for (let attempt = 0; ; attempt++) {
    try {
      return renameSync(tmp, path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        process.platform !== 'win32' ||
        attempt >= 5 ||
        !['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '')
      )
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * 2 ** attempt);
    }
  }
}

/** 复盘、颁奖各自重新组装影片。保住已保存的随机镜头标识，避免先剪出的片头在追加问答后失效。 */
export function saveSubtitleStage(path: string, film: Film) {
  if (existsSync(path)) {
    const before: Film = JSON.parse(readFileSync(path, 'utf8'));
    if (before.shots.length > film.shots.length) return;
    const shots = film.shots.map((shot, i) => {
      const old = before.shots[i];
      return old ? { ...shot, scene: { ...shot.scene, marker: old.scene.marker } } : shot;
    });
    if (
      JSON.stringify({ cast: film.cast, shots: shots.slice(0, before.shots.length) }) !==
      JSON.stringify(before)
    )
      throw Error('续录前后素材不一致');
    return atomicJson(path, { cast: film.cast, shots });
  }
  atomicJson(path, film);
}

/** 仅适用于不依赖本地常驻会话的兼容接口字幕局，不把录制凭据或隐藏素材下发给网页。 */
export function openJournal(
  check: string,
  request: StudioRequest,
  resume: boolean,
  previous: History = [],
  themeSeed?: number,
) {
  if (resume && themeSeed !== undefined) throw Error('续录不能重新指定阵营');
  const { source } = request;
  if (
    source.kind !== 'models' ||
    source.voice ||
    source.previewFirst ||
    Object.values(source.cast).some((c) => c === 'deepseek' || c.provider !== 'openai')
  ) {
    if (resume || themeSeed !== undefined)
      throw new Error('续录和指定阵营只支持自定义接口的字幕局');
    return;
  }
  const path = check + 'recording.json';
  const lock = check + 'recording.lock';
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  const close = () => unlinkSync(lock);
  try {
    if (!resume && existsSync(path)) throw new Error('已有录制，不能重新开局');
    const prior = resume ? schema.parse(JSON.parse(readFileSync(path, 'utf8'))) : undefined;
    if (
      prior &&
      (!isDeepStrictEqual(prior.request.source, source) ||
        prior.request.mode !== request.mode ||
        prior.request.id !== prior.progress.id ||
        prior.progress.status === 'ready')
    )
      throw new Error('选角已变更或本集已完成，不能续录');
    const original = prior?.request ?? request;
    const progress = prior?.progress ?? initialProgress(original);
    progress.status = 'game';
    const gameId = prior?.gameId ?? randomUUID();
    const seed = prior?.seed ?? themeSeed ?? randomInt(1, 2 ** 31 - 1);
    const entries: [string, unknown][] = prior?.entries ?? [];
    // 续录必须复用开局时的材料。旧日志未带往事，续录时也不能突然多出来。
    const history = prior ? (prior.history ?? []) : previous;
    const data = { version: 1, request: original, gameId, seed, progress, entries, history };
    let cursor = 0;
    function checkEnd() {
      if (cursor !== entries.length) throw new Error('续录与原局顺序不一致');
    }
    const journal: RecordingJournal = {
      gameId,
      seed,
      started: progress.created,
      checkEnd,
      read<T>(key: string) {
        const row = entries[cursor];
        if (!row) return;
        if (row[0] !== key) throw new Error('续录步骤与原局不一致');
        cursor++;
        return row[1] as T;
      },
      append(key, value) {
        checkEnd();
        entries.push([key, value]);
        cursor++;
        journal.sync();
      },
      sync() {
        atomicJson(path, data);
      },
    };
    journal.sync();
    return { journal, progress, request: original, history, close };
  } catch (error) {
    close();
    throw error;
  }
}
