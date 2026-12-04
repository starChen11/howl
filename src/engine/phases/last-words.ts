import type { Action } from '@shared/actions';
import type { GameState, LastWordsMode, SeatId } from '@shared/domain';

import { isAlive } from '../queries';
import { rejectionDraft } from '../reject';
import type { EventDraft } from '../step';
import { enterNight } from './vote';
import { phaseChangedDraft } from './visibility';

/**
 * 首夜与放逐遗言（RFC-024）。
 *
 * **本阶段不新增 action 类型**：玩家与 AI 都复用现有的 `SPEECH` / `SPEECH_SKIP`，
 * 这样既有的通道、流式输出与降级逻辑不需要第二套契约。
 *
 * 遗言与普通白天发言有两个关键差异：
 * 1. 发言人**已经出局**，所以校验里不能出现 `isAlive`；
 * 2. 顺序由 `lastWords.seats` 单独维护，不复用白天的 `speech` cursor。
 */

/** 当前遗言名单（已按座位升序）；不在遗言阶段或尚未开始时为空。 */
export function lastWordsSeatsOf(state: GameState): SeatId[] {
  return [...(state.lastWords?.seats ?? [])].sort((a, b) => a - b);
}

/** 当前该发表遗言的席位；全员说完返回 `undefined`。 */
export function nextLastWordsSpeaker(state: GameState): SeatId | undefined {
  const lastWords = state.lastWords;
  if (lastWords === undefined) return undefined;
  return lastWords.seats.find((seat) => !lastWords.spoken.includes(seat));
}

/**
 * 开始一段遗言：先写入 `LAST_WORDS_STARTED`，再切到 `DAY_LAST_WORDS`。
 *
 * `hunterShotPending` 只在首夜需要：被狼刀死的hunter遗言结束后要开枪。
 * 被毒死的hunter不会进入开枪（RUL-11 / FR-17），调用方必须按死因传 `false`。
 */
export function startLastWordsDraft(
  state: GameState,
  seats: readonly SeatId[],
  mode: LastWordsMode,
  hunterShotPending: boolean,
): EventDraft[] {
  const sorted = [...new Set(seats)].sort((a, b) => a - b);
  if (sorted.length === 0) {
    throw new Error('遗言名单为空：调用方应先判断是否有死者');
  }

  return [
    {
      type: 'LAST_WORDS_STARTED',
      visibleTo: 'public',
      payload: {
        day: state.day,
        seats: sorted,
        mode,
        hunterShotPending,
      },
    },
    phaseChangedDraft(state.phase, 'DAY_LAST_WORDS'),
  ];
}

/**
 * 遗言全部说完后的去向（RFC-024 §2）。
 *
 * 首夜与放逐共用这个入口，但按 `lastWords.mode` 走两套规则：
 * - 首夜：自曝 → 开枪 / 入夜；hunter → 开枪；死亡警长 → 移交；存活警长 → 定序；否则发言；
 * - 放逐：hunter → 开枪；死亡警长 → 移交（按 DAY_LYNCH 语义，移交后入夜）；否则入夜。
 */
export function afterLastWordsDrafts(state: GameState, spoken: readonly SeatId[]): EventDraft[] {
  const lastWords = state.lastWords;
  if (lastWords === undefined) {
    throw new Error('遗言阶段结束了，但状态里没有 lastWords');
  }

  const remaining = lastWords.seats.filter((seat) => !spoken.includes(seat));
  if (remaining.length > 0) return [];

  const from = state.phase;

  if (lastWords.mode === 'exile') {
    if (lastWords.hunterShotPending) {
      return [phaseChangedDraft(from, 'DAY_HUNTER_SHOOT')];
    }
    const sheriff = state.sheriffSeat ?? null;
    if (sheriff !== null && !isAlive(state, sheriff)) {
      return [phaseChangedDraft(from, 'DAY_BADGE_TRANSFER')];
    }
    return enterNight(from);
  }

  // 首夜：竞选期自曝会让本局没有警长，公布死讯后直接开枪 / 入夜（RFC-022 §2.2）。
  if (state.sheriffElectionFailure === 'self-exposed') {
    return lastWords.hunterShotPending
      ? [phaseChangedDraft(from, 'NIGHT_HUNTER_SHOOT')]
      : enterNight(from);
  }

  if (lastWords.hunterShotPending) {
    return [phaseChangedDraft(from, 'NIGHT_HUNTER_SHOOT')];
  }

  const sheriff = state.sheriffSeat ?? null;
  if (sheriff !== null && !isAlive(state, sheriff)) {
    return [phaseChangedDraft(from, 'DAY_BADGE_TRANSFER')];
  }
  if (sheriff !== null) {
    return [phaseChangedDraft(from, 'DAY_SHERIFF_ORDER')];
  }
  return [phaseChangedDraft(from, 'DAY_SPEECH')];
}

/** 一名死者的 `SPEECH` / `SPEECH_SKIP`：校验轮次、写公开事件、必要时推进阶段。 */
export function lastWordsSpeechDraft(
  state: GameState,
  action: Extract<Action, { type: 'SPEECH' | 'SPEECH_SKIP' }>,
): EventDraft[] {
  const expected = nextLastWordsSpeaker(state);
  if (action.seat !== expected) {
    return [
      rejectionDraft({
        action,
        code: 'NOT_YOUR_TURN',
        message:
          expected === undefined
            ? `遗言已经结束，${action.seat} 号不能再发言`
            : `还没轮到席位 ${action.seat} 发表遗言，当前该 ${expected} 号`,
        seat: action.seat,
      }),
    ];
  }

  const event: EventDraft =
    action.type === 'SPEECH'
      ? {
          type: 'LAST_WORDS',
          visibleTo: 'public',
          payload: { seat: action.seat, text: action.text },
        }
      : {
          type: 'LAST_WORDS_SKIPPED',
          visibleTo: 'public',
          payload: { seat: action.seat },
        };

  const lastWords = state.lastWords;
  const spoken = [...(lastWords?.spoken ?? []), action.seat];
  const remaining = (lastWords?.seats ?? []).filter((seat) => !spoken.includes(seat));

  return remaining.length > 0 ? [event] : [event, ...afterLastWordsDrafts(state, spoken)];
}
