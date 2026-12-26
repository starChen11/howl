import type { GameState, Phase, SeatId } from '@shared/domain';
import { effectiveVisibility, isVisibleTo } from '@shared/visibility';
import type { ProjectedContext, ProjectedPhase, ProjectInput } from '@shared/project';
import type { EventEnvelope, GameEventMap } from '@shared/events';

import { applyEvent } from '@engine/apply';
import {
  badgeOf,
  sheriffElectionView,
  sheriffOrderOptions,
  sheriffSeatOf,
} from '@engine/phases/sheriff';
import { createEmptyState } from '@engine/init';
import { seatAt } from '@engine/queries';
import { speechOrder } from '@engine/phases/day';
import { knowledgeOf } from './knowledge';
import { legalTargetsOf } from './targets';
import { visibleDegradation } from './degradation';
import { resolveSpeechSources } from './speech-source';
import { annotateSpeechThoughts } from './speech-thought';

function speechContextOf(state: GameState, observer: SeatId): ProjectedContext['speech'] {
  const phases = new Set([
    'DAY_SPEECH',
    'DAY_PK_SPEECH',
    'DAY_SHERIFF_SPEECH',
    'DAY_SHERIFF_PK',
    'DAY_SHERIFF_FINAL_SPEECH',
  ]);
  if (!phases.has(state.phase)) return undefined;
  const order = speechOrder(state);
  const spoken =
    state.phase === 'DAY_SHERIFF_FINAL_SPEECH'
      ? state.sheriffFinalSpeechDone === true &&
        state.sheriffSeat !== null &&
        state.sheriffSeat !== undefined
        ? [state.sheriffSeat]
        : []
      : [...new Set(state.speech?.spoken ?? state.sheriffSpeech?.spoken ?? [])];
  const current = order.find((seat) => !spoken.includes(seat)) ?? null;
  const index = current === null ? -1 : order.indexOf(current);
  const sheriffFinalAfter =
    state.phase === 'DAY_SPEECH' &&
    state.sheriffSeat !== null &&
    state.sheriffSeat !== undefined &&
    state.seats.some((seat) => seat.seat === state.sheriffSeat && seat.alive);
  const next: ProjectedContext['speech'] extends infer T
    ? T extends { next: infer N }
      ? N
      : never
    : never = (() => {
    switch (state.phase) {
      case 'DAY_PK_SPEECH':
        return 'DAY_VOTE_RUNOFF';
      case 'DAY_SHERIFF_SPEECH':
        return 'DAY_SHERIFF_WITHDRAW';
      case 'DAY_SHERIFF_PK':
        return 'DAY_SHERIFF_RUNOFF';
      case 'DAY_SHERIFF_FINAL_SPEECH':
        return 'DAY_VOTE';
      default:
        return sheriffFinalAfter ? 'DAY_SHERIFF_FINAL_SPEECH' : 'DAY_VOTE';
    }
  })();
  return {
    order,
    spoken,
    current,
    afterCurrent: index === -1 ? [] : order.slice(index + 1),
    selfSpoken: spoken.includes(observer),
    sheriffFinalAfter,
    next,
  };
}

/** 遗言阶段的公开进度（RFC-024）。只读状态里的派生字段，不额外计算顺序。 */
function lastWordsContextOf(state: GameState, observer: SeatId): ProjectedContext['lastWords'] {
  const lastWords = state.lastWords;
  if (state.phase !== 'DAY_LAST_WORDS' || lastWords === undefined) return undefined;
  const seats = [...lastWords.seats].sort((a, b) => a - b);
  const spoken = [...lastWords.spoken];
  return {
    seats,
    spoken,
    current: seats.find((seat) => !spoken.includes(seat)) ?? null,
    selfSpoken: spoken.includes(observer),
    mode: lastWords.mode,
  };
}

/** 视图与操作回执共用按发生时点判定的历史，保留原始顺序。 */
export function visibleHistory(
  events: readonly EventEnvelope[],
  observer: SeatId,
  excludeSeq?: number,
) {
  const visible: EventEnvelope[] = [];
  let cursor: GameState = createEmptyState();
  // 白天（死讯已公布后）的 hunter 开枪是公开动作：中枪者的死亡应当立刻可见。
  // 夜里开枪发生在公布前，仍等 `DAY_STARTED` 再公开（C-28）。
  const declaredShotVictims = new Set<SeatId>();

  for (const event of resolveSpeechSources(events)) {
    // 折叠到「这条事件之后」的状态，再拿它判断可见性。
    cursor = applyEvent(cursor, event as never);
    if (event.type === 'HUNTER_SHOOT') {
      const payload = event.payload as { target: SeatId | null };
      if (payload.target !== null && cursor.dayAnnounced === true) {
        declaredShotVictims.add(payload.target);
      }
    }

    if (!isVisibleTo(event, observer, cursor)) continue;

    const visibleTo = effectiveVisibility(event, cursor);
    if (event.type === 'DEGRADED') {
      visible.push({ ...event, visibleTo, payload: visibleDegradation(event) });
      continue;
    }
    if (event.type === 'REJECTED' && projectedPhaseOf(cursor.phase) === 'NIGHT') {
      // C-444：只隐藏消息仍可逐个试交动作，用「不是你的回合」与「阶段不符」探出谁在行动。
      // 按拒绝发生时的阶段统一对外反馈。原始审计和本人可见的用药等具体错误保持原样。
      const { actionType, code } = event.payload as GameEventMap['REJECTED'];
      if (code === 'PHASE_MISMATCH' || code === 'NOT_YOUR_TURN') {
        const payload: GameEventMap['REJECTED'] = {
          actionType,
          code: 'PHASE_MISMATCH',
          message: '当前无法执行此操作，请查看本轮提示。',
        };
        visible.push({ ...event, visibleTo, payload });
        continue;
      }
    }
    visible.push(visibleTo === event.visibleTo ? event : { ...event, visibleTo });
  }
  // 先用本席有权看到的历史核实判断，再排除当轮。排除不能让一条失据的判断重新出现。
  const annotated = annotateSpeechThoughts(visible, observer);
  return {
    visible:
      excludeSeq === undefined ? annotated : annotated.filter((event) => event.seq !== excludeSeq),
    declaredShotVictims,
  };
}

/** RFC-007 §2.1 / §2.3。只读取本席有权看到的历史，不缓存跨轮视图。 */
export function project(input: ProjectInput): ProjectedContext {
  const { state, events, observer, pending, excludeSeq } = input;
  const { visible, declaredShotVictims } = visibleHistory(events, observer, excludeSeq);
  const publicEvents = visible.filter((event) => event.visibleTo === 'public');
  const privateEvents = visible.filter((event) => event.visibleTo !== 'public');
  const self = seatAt(state, observer);

  // 观察者「知道死了谁」的来源只有两种：公开的 `PLAYER_DIED`（放逐 / 开枪），
  // 以及天亮时公布的 `DAY_STARTED.diedLastNight`。夜间的 `PLAYER_DIED` 是 server 可见的，
  // 不会进这里——所以当夜死者不会提前泄漏（C-28）。
  const knownDead = new Set<SeatId>(declaredShotVictims);
  for (const event of visible) {
    if (event.type === 'PLAYER_DIED') {
      knownDead.add((event.payload as { seat: SeatId }).seat);
    }
    if (event.type === 'DAY_STARTED') {
      const payload = event.payload as { diedLastNight: SeatId[] };
      for (const seat of payload.diedLastNight) knownDead.add(seat);
    }
  }

  // 终局是例外：对局结束时身份与死亡全部揭示（复盘的前提）。此时没有「等天亮公布」
  // 这回事——包括「夜里直接分出胜负、没走到天亮」的终局。
  if (state.phase === 'FINISHED') {
    for (const seat of state.seats) {
      if (!seat.alive) knownDead.add(seat.seat);
    }
  }

  const aliveSeats = state.seats
    .filter((seat) => !knownDead.has(seat.seat))
    .map((seat) => seat.seat);

  const speechCtx = speechContextOf(state, observer);
  const lastWordsCtx = lastWordsContextOf(state, observer);

  return {
    self: {
      seat: observer,
      role: self.role,
      alive: self.alive,
      personaId: self.personaId ?? null,
    },
    phase: projectedPhaseOf(state.phase),
    day: state.day,
    aliveSeats,
    deadSeats: [...knownDead].sort((a, b) => a - b),
    publicEvents,
    privateEvents,
    knowledge: knowledgeOf(state, observer, visible, pending),
    legalTargets: legalTargetsOf(state, pending, aliveSeats, observer),
    // RFC-022 §13.6：警长、警徽与竞选都是公开信息。`sheriffVotes` 不在视图里——
    // 警长票唱票前是暗投，只能按 `self:<seat>` 可见性分发（见 `sheriffElectionView`）。
    sheriffSeat: sheriffSeatOf(state),
    badge: badgeOf(state),
    sheriff: sheriffElectionView(state, observer),
    ...(state.phase === 'DAY_SHERIFF_ORDER'
      ? { sheriffOrderOptions: sheriffOrderOptions(state) }
      : {}),
    ...(speechCtx === undefined ? {} : { speech: speechCtx }),
    ...(lastWordsCtx === undefined ? {} : { lastWords: lastWordsCtx }),
    pending,
    ...(self.role === 'wolf' && self.alive
      ? {
          wolfVoteOpen: state.phase === 'NIGHT_WOLVES' || state.phase === 'NIGHT_WOLF_RUNOFF',
          wolfCandidates:
            state.phase === 'NIGHT_WOLF_RUNOFF'
              ? [...(state.wolfRunoff ?? [])]
              : aliveSeats.filter((seat) => seatAt(state, seat).role !== 'wolf'),
        }
      : {}),
  };
}

/**
 * 阶段折叠（C-28）：夜间的子阶段会泄漏身份存活状态——
 *
 * - 看到 `NIGHT_SEER` 说明 seer 还活着；
 * - 看到 `NIGHT_WITCH` 说明 witch 还活着；
 * - 看到 `NIGHT_HUNTER_SHOOT` 说明 hunter 今夜被 wolf 刀杀（被毒杀不会开枪）。
 *
 * 所以夜里一律告诉观察者「天黑了」。白天的不需要折叠：那些阶段全场都醒着。
 */
export function projectedPhaseOf(phase: Phase): ProjectedPhase {
  return phase.startsWith('NIGHT_') ? 'NIGHT' : phase;
}

/** 观察者是否能看到这条事件（投影用的便捷包装，语义与 `isVisibleTo` 一致）。 */
export function observes(state: GameState, event: EventEnvelope, observer: SeatId): boolean {
  return isVisibleTo(event, observer, state);
}
