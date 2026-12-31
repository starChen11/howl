import { familyMap } from '@shared/studio-families';
import { randomInt, randomUUID } from 'node:crypto';
import type { StudioProgress, StudioRequest } from '@shared/studio';
import { phaseLabel } from '@shared/phase-labels';
import { releaseUsage, restoreStudioUsage, studioUsageOf } from '../llm/usage';
import type { RecordingJournal } from './journal';
import { characterLine } from '../voice/line';
import { deliveryCue } from '../voice/delivery';
import { synthesizeVoice } from '../voice/tts';
import { assembleFilm, snapshotOf, type Film, type Recording } from './film';
import type { History } from './memory';
import { players } from './players';
import { recordReview } from './review';

export interface Material {
  film: Film;
  recordings: Recording[];
  seed: number;
}
export interface Job {
  history?: History;
  journal?: RecordingJournal;
  progress: StudioProgress;
  signal: AbortSignal;
  saveAudio: (id: string, audio: Uint8Array) => Promise<void>;
  saveGame?: (film: Film) => Promise<void>;
  prepare?: (material: Material) => Promise<void>;
  linked?: () => Promise<void>;
}

export function initialProgress(request: StudioRequest): StudioProgress {
  const { source, id } = request;
  const families = familyMap(source);
  return {
    id,
    created: Date.now(),
    ...(families ? { families } : {}),
    demo: source.kind === 'demo',
    voiced: source.kind === 'models' && source.voice,
    status: 'game',
    day: 1,
    stage: '准备开局',
    calls: 0,
    recordings: 0,
    missing: 0,
    total: 0,
  };
}

/** 每个素材镜头只绑定一份录音，剪辑中的回放和不同视角复用同一份。 */
export async function dub(
  recordings: Recording[],
  seed: number,
  job: Job,
  speak: typeof synthesizeVoice = synthesizeVoice,
) {
  const { progress, signal } = job;
  progress.status = 'dubbing';
  progress.stage = '日语配音';
  progress.total = recordings.length;
  progress.missing = 0;
  progress.recordings = 0;
  for (const { scene, phase, take } of recordings) {
    signal.throwIfAborted();
    if (scene.audio) {
      progress.recordings++;
      continue;
    }
    if (!take?.ja || !scene.seat) {
      progress.missing++;
      continue;
    }
    const line = characterLine(seed, scene.seat, scene.text, phase);
    const result = await speak(
      {
        text: take.ja,
        voiceId: line.voiceId,
        instruction: line.instruction + deliveryCue(take.delivery),
      },
      { signal },
    );
    signal.throwIfAborted();
    if (!result.ok) {
      progress.missing++;
      continue;
    }
    const clip = randomUUID();
    await job.saveAudio(clip, result.audio);
    scene.audio = clip;
    try {
      await job.linked?.();
    } catch (error) {
      delete scene.audio;
      throw error;
    }
    progress.recordings++;
  }
}

export async function produce(request: StudioRequest, job: Job): Promise<Film> {
  const { progress, signal } = job;
  const families = familyMap(request.source);
  if (families && request.source.kind === 'models' && request.source.voice)
    throw new Error('中文节目请先制作字幕版');
  // 与真人游戏、其它浏览器以及请求幂等键隔离，绝不借用已存在的游戏 ID 或会话。
  const { journal } = job;
  const id = journal?.gameId ?? randomUUID();
  const seed = journal?.seed ?? randomInt(1, 2 ** 31 - 1);
  if (journal && progress.usage) restoreStudioUsage(id, progress.usage);
  function syncUsage() {
    const details = studioUsageOf(id);
    if (details.length) progress.usage = details;
  }
  const cast = players(
    { ...request, id },
    seed,
    {
      signal,
      beforeRequest: () => {
        signal.throwIfAborted();
        syncUsage();
        progress.calls++;
        journal?.sync();
      },
    },
    job.history,
  );
  if (request.source.kind === 'models') progress.sharedGames = cast.sharedGames;
  const record = async () => {
    try {
      const match = await cast.play((day, phase) => {
        progress.day = day;
        progress.stage = phase.startsWith('NIGHT') ? '夜间行动' : phaseLabel(phase);
      }, journal);
      syncUsage();
      const snapshot = snapshotOf(match);
      progress.status = 'review';
      const demo = request.source.kind === 'demo';
      const modelFor = (seat: Parameters<typeof cast.configFor>[0]) =>
        demo ? '离线演示' : cast.configFor(seat).model;
      if (!demo && job.saveGame) {
        progress.stage = '比赛已保存，准备复盘';
        await job.saveGame(assembleFilm(match, snapshot, [], modelFor, families).film);
        signal.throwIfAborted();
      }
      const save = job.saveGame;
      const review = await recordReview({
        ...(journal ? { journal } : {}),
        snapshot,
        signal,
        ...(demo ? {} : { configFor: cast.configFor }),
        ...(!demo && save
          ? {
              saveReview: (lines) =>
                save(assembleFilm(match, snapshot, lines, modelFor, families).film),
            }
          : {}),
        progress: (stage) => {
          progress.stage = stage;
        },
      });
      journal?.checkEnd();
      return assembleFilm(match, snapshot, review, modelFor, families);
    } finally {
      syncUsage();
      releaseUsage(id);
      await cast.close();
    }
  };
  const { film, recordings } = await record();
  if (progress.voiced) {
    await job.prepare?.({ film, recordings, seed });
    if (request.source.kind === 'models' && !request.source.previewFirst)
      await dub(recordings, seed, job);
  }
  signal.throwIfAborted();
  return film;
}
