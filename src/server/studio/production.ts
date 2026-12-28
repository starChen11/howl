import { randomInt, randomUUID } from 'node:crypto';
import type { StudioProgress, StudioRequest } from '@shared/studio';
import { phaseLabel } from '@shared/phase-labels';
import { releaseUsage } from '../llm/usage';
import { characterLine } from '../voice/line';
import { deliveryCue } from '../voice/delivery';
import { synthesizeVoice } from '../voice/tts';
import { assembleFilm, snapshotOf, type Film, type Recording } from './film';
import { players } from './players';
import { recordReview } from './review';

export interface Job {
  progress: StudioProgress;
  signal: AbortSignal;
  saveAudio: (id: string, audio: Uint8Array) => Promise<void>;
}

export function initialProgress(request: StudioRequest): StudioProgress {
  const { source, id } = request;
  return {
    id,
    created: Date.now(),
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

/** 配音仅在制作时进行一次。每个镜头对应一个不含席位或语义的随机音频标识。 */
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
  for (const { scene, phase, take } of recordings) {
    signal.throwIfAborted();
    if (!take || !scene.seat) {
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
    progress.recordings++;
  }
}

export async function produce(request: StudioRequest, job: Job): Promise<Film> {
  const { progress, signal } = job;
  // 与真人游戏、其它浏览器以及请求幂等键隔离，绝不借用已存在的游戏 ID 或会话。
  const id = randomUUID();
  const seed = randomInt(1, 2 ** 31 - 1);
  const cast = players({ ...request, id }, seed, {
    signal,
    beforeRequest: () => {
      signal.throwIfAborted();
      progress.calls++;
    },
  });
  const record = async () => {
    try {
      const match = await cast.play((day, phase) => {
        progress.day = day;
        progress.stage = phase.startsWith('NIGHT') ? '夜间行动' : phaseLabel(phase);
      });
      const snapshot = snapshotOf(match);
      progress.status = 'review';
      const demo = request.source.kind === 'demo';
      const review = await recordReview({
        snapshot,
        signal,
        ...(demo ? {} : { configFor: cast.configFor }),
        progress: (stage) => {
          progress.stage = stage;
        },
      });
      return assembleFilm(match, snapshot, review, (seat) =>
        demo ? '离线演示' : cast.configFor(seat).model,
      );
    } finally {
      await cast.close();
      releaseUsage(id);
    }
  };
  const { film, recordings } = await record();
  if (progress.voiced) await dub(recordings, seed, job);
  signal.throwIfAborted();
  return film;
}
