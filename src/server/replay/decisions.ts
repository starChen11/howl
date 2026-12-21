import type { EventEnvelope, GameEvent } from '@shared/events';
import type { Phase } from '@shared/domain';

type Choice = Extract<
  GameEvent,
  { type: 'SPEECH' | 'LAST_WORDS' | 'SHERIFF_SPEECH' | 'VOTE_CAST' }
>;

const speechExits: Partial<Record<Phase, Phase[]>> = {
  DAY_SPEECH: ['DAY_SHERIFF_FINAL_SPEECH', 'DAY_VOTE'],
  DAY_SHERIFF_FINAL_SPEECH: ['DAY_VOTE'],
  DAY_PK_SPEECH: ['DAY_VOTE_RUNOFF'],
  DAY_SHERIFF_SPEECH: ['DAY_SHERIFF_WITHDRAW'],
  DAY_SHERIFF_PK: ['DAY_SHERIFF_RUNOFF'],
  DAY_LAST_WORDS: [
    'NIGHT_HUNTER_SHOOT',
    'DAY_HUNTER_SHOOT',
    'DAY_BADGE_TRANSFER',
    'DAY_SHERIFF_ORDER',
    'DAY_SPEECH',
    'NIGHT_WOLF_CHAT',
  ],
};

/** 一次动作之后，只有该动作直接引起的结算可以属于同一决定。 */
function validTail(choice: Choice, phase: Phase, tail: GameEvent[]): boolean {
  if (choice.type !== 'VOTE_CAST') {
    const rightKind =
      phase === 'DAY_LAST_WORDS'
        ? 'LAST_WORDS'
        : phase === 'DAY_SHERIFF_SPEECH' || phase === 'DAY_SHERIFF_PK'
          ? 'SHERIFF_SPEECH'
          : 'SPEECH';
    const exits = speechExits[phase];
    if (!exits || choice.type !== rightKind) return false;
    if (tail.length === 0) return true;
    const last = tail.at(-1);
    if (last?.type !== 'PHASE_CHANGED' || !exits.includes(last.payload.to)) return false;
    if (last.payload.from && last.payload.from !== phase) return false;
    return (
      tail.length === 1 ||
      (tail.length === 2 &&
        tail[0]?.type === 'NIGHT_STARTED' &&
        last.payload.to === 'NIGHT_WOLF_CHAT')
    );
  }
  if (phase !== 'DAY_VOTE' && phase !== 'DAY_VOTE_RUNOFF') return false;
  if (!tail.length) return true;
  if (tail[0]?.type !== 'VOTE_REVEALED') return false;
  const after = tail.slice(1);
  if (!after.length) return true;
  if (after[0]?.type === 'NIGHT_STARTED') after.shift();
  const turn = after.shift();
  if (turn?.type !== 'PHASE_CHANGED' || (turn.payload.from && turn.payload.from !== phase))
    return false;
  switch (turn.payload.to) {
    case 'DAY_PK_SPEECH':
      return phase === 'DAY_VOTE' && !after.length;
    case 'NIGHT_WOLF_CHAT':
      return !after.length;
    case 'DAY_LYNCH': {
      if (!after.length) return true;
      const death = after.shift();
      if (death?.type !== 'PLAYER_DIED' || death.payload.cause !== 'lynch') return false;
      if (!after.length) return true;
      const next = after.shift();
      if (next?.type === 'GAME_ENDED') return !after.length;
      if (next?.type !== 'LAST_WORDS_STARTED') return false;
      return (
        after.length === 0 ||
        (after.length === 1 &&
          after[0]?.type === 'PHASE_CHANGED' &&
          after[0].payload.to === 'DAY_LAST_WORDS')
      );
    }
    default:
      return false;
  }
}

/** 只给唯一的、落在动作版本之后的同席审计建立引用。真人、降级和旧数据照常保留原文。 */
export function decisionRefs(events: readonly EventEnvelope[], playerSeat: number | undefined) {
  const refs: Partial<Record<number, number>> = {};
  const log = events as readonly GameEvent[];
  const counts: Partial<Record<number, number>> = {};
  const phases: (Phase | undefined)[] = [];
  let current: Phase | undefined;
  for (const event of log) {
    if (event.type === 'PHASE_CHANGED') current = event.payload.to;
    else if (
      event.type === 'DAY_STARTED' ||
      event.type === 'NIGHT_STARTED' ||
      event.type === 'SHERIFF_ELECTION_STARTED'
    )
      current = undefined;
    if (event.type === 'AI_THOUGHT') {
      const key = event.payload.decisionSeq;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    phases.push(current);
  }
  for (const [index, audit] of log.entries()) {
    if (audit.type !== 'AI_THOUGHT') continue;
    const { decisionSeq, decisionAction, phase, seat, target, reason } = audit.payload;
    // 有降级时，版本号后紧挨的是 DEGRADED，审计不可配对。
    if (
      !phase ||
      seat === playerSeat ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      counts[decisionSeq] !== 1 ||
      log[index - 1]?.seq !== decisionSeq ||
      audit.seq !== decisionSeq + 1
    )
      continue;
    for (let i = index - 1; i >= 0; i--) {
      const action = log[i];
      if (!action) break;
      if (
        action.type === 'VOTE_CAST' ||
        action.type === 'SPEECH' ||
        action.type === 'SHERIFF_SPEECH' ||
        action.type === 'LAST_WORDS'
      ) {
        const matches =
          action.type === 'VOTE_CAST'
            ? decisionAction === 'VOTE' && target !== undefined && target === action.payload.target
            : decisionAction === 'SPEECH' && target === undefined;
        if (
          matches &&
          phase === phases[i] &&
          seat === action.payload.seat &&
          validTail(action, phase, log.slice(i + 1, index))
        )
          refs[action.seq] = audit.seq;
        break;
      }
      if (
        action.type !== 'PHASE_CHANGED' &&
        action.type !== 'VOTE_REVEALED' &&
        action.type !== 'PLAYER_DIED' &&
        action.type !== 'NIGHT_STARTED' &&
        action.type !== 'GAME_ENDED' &&
        action.type !== 'LAST_WORDS_STARTED'
      )
        break;
    }
  }
  return refs;
}
