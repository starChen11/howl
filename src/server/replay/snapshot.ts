import type { GameState } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import type { Claim } from '@shared/events';
import type { AiMode } from '@shared/api';
import { conditionLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import { characterIdsBySeat } from '../../character-seats';
import { CHARACTERS } from '@shared/characters';
import type { ReplaySnapshot, ThoughtEntry } from '@shared/replay';
import { buildTimeline } from './timeline';
import { usageOf } from '../llm/usage';
export { buildTimeline } from './timeline';

/**
 * 复盘快照（RFC-014 §2.1）。
 *
 * 三件事只有这里做对，复盘才有意义：
 * 1. **纯派生**：只读已记录的事件与状态，**不重新调用模型**——否则同一局的复盘每次都不一样；
 * 2. **不持有状态引用**：只存值拷贝，状态释放后仍可读（NFR-17 / DATA-6）；
 * 3. **推理只取结构化 `reason`**：`reasoning_content` 是诊断信息，不进复盘（AI-5）。
 */

export function buildReplaySnapshot(
  state: GameState,
  events: readonly EventEnvelope[],
  input: {
    gameId: string;
    seed: number;
    finishedAt: number;
    now?: () => number;
    aiMode?: AiMode;
    playerSeat?: number;
  },
): ReplaySnapshot {
  const actors = characterIdsBySeat(input.seed);
  const timeline = buildTimeline(state, events, input.playerSeat);
  const ended = events.find((event) => event.type === 'GAME_ENDED');
  const endedPayload = ended?.payload as { result: 'wolf' | 'good'; condition: string } | undefined;

  return {
    gameId: input.gameId,
    seed: input.seed,
    finishedAt: input.finishedAt,
    result: endedPayload?.result ?? 'good',
    winCondition: conditionLabel(endedPayload?.condition ?? ''),
    ...(input.aiMode === undefined ? {} : { aiMode: input.aiMode }),
    ...(input.playerSeat === undefined ? {} : { playerSeat: input.playerSeat }),
    timeline,
    seats: state.seats.map((seat) => ({
      seat: seat.seat,
      role: seat.role,
      roleLabel: ROLE_LABELS[seat.role] ?? seat.role,
      personaId: seat.personaId ?? null,
      personaLabel: seat.personaId === undefined ? null : CHARACTERS[actors[seat.seat]].trait,
      alive: seat.alive,
    })),
    thoughts: buildThoughts(events),
    degraded: events.filter((event) => event.type === 'DEGRADED').map((event) => event.seq),
    usage: usageOf(input.gameId),
  };
}

/** 推理：只认 `AI_THOUGHT.payload.reason`（AI-5）。 */
export function buildThoughts(events: readonly EventEnvelope[]): ThoughtEntry[] {
  return events
    .filter((event) => event.type === 'AI_THOUGHT')
    .map((event) => {
      const payload = event.payload as {
        reason: string;
        claim?: Claim;
        decisionSeq: number;
        seat: number;
        phase?: string;
        decisionAction?: string;
        target?: number | 'abstain';
        detail?: string;
      };
      const phase = payload.phase ?? '';
      const votePhases = new Set([
        'DAY_VOTE',
        'DAY_VOTE_RUNOFF',
        'DAY_SHERIFF_VOTE',
        'DAY_SHERIFF_RUNOFF',
        'DAY_BADGE_TRANSFER',
      ]);
      const kind: ThoughtEntry['kind'] = phase.startsWith('NIGHT')
        ? 'night-action'
        : votePhases.has(phase)
          ? 'vote'
          : 'speech';
      let chose = '';
      if (payload.decisionAction === 'SHERIFF_ORDER' && payload.target !== undefined) {
        chose = `从 ${payload.target} 号开始${payload.detail === undefined ? '' : `（${payload.detail}）`}`;
      } else if (payload.decisionAction === 'BADGE_TRANSFER') {
        chose =
          payload.target === undefined ? (payload.detail ?? '') : `移交给 ${payload.target} 号`;
      } else if (payload.target !== undefined) {
        chose =
          payload.target === 'abstain'
            ? '弃权'
            : payload.decisionAction === 'SHERIFF_VOTE' || payload.decisionAction === 'VOTE'
              ? `投 ${payload.target} 号`
              : `选择 ${payload.target} 号`;
      } else if (payload.detail !== undefined) {
        chose = payload.detail;
      }
      const thought: ThoughtEntry = {
        seq: event.seq,
        seat: payload.seat,
        kind,
        reason: payload.reason,
        chose,
      };
      if (payload.claim !== undefined) thought.claim = payload.claim;
      return thought;
    })
    .sort((a, b) => a.seq - b.seq || a.seat - b.seat);
}
