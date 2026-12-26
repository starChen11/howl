import type { EventEnvelope, GameEventMap } from '@shared/events';

import type { OutcomeCarrier } from '../ai/decision-outcome';

export type VoteJournal = Pick<OutcomeCarrier, 'gameId' | 'decisionOutcomes'>;
interface DatedEvent {
  event: EventEnvelope;
  phase: string;
  day: number;
}

/** 末票可以先触发揭票与换日，再写补位。仅用同局账本明确关联的投票校正日期。
 * 账本缺失、矛盾、重复引用或指向别轮时，真相保留补位事件自身的日期。
 */
export function voteFallbackDays(
  gameId: string,
  dated: readonly DatedEvent[],
  journal?: VoteJournal,
) {
  const days: Partial<Record<number, number>> = {};
  if (!journal?.decisionOutcomes?.length || !gameId || journal.gameId !== gameId) return days;

  const bySeq: Partial<Record<number, DatedEvent>> = {};
  let previous = 0;
  for (const item of dated) {
    const { seq, gameId: id } = item.event;
    if (id !== gameId || !Number.isSafeInteger(seq) || seq <= previous) return days;
    bySeq[seq] = item;
    previous = seq;
  }
  const votes = new Set<number>();
  const faults = new Set<number>();
  const ambiguous = new Set<number>();
  for (const { eventSeq, degradedSeq } of journal.decisionOutcomes) {
    if (eventSeq === undefined || degradedSeq === undefined) continue;
    if (votes.has(eventSeq)) ambiguous.add(eventSeq);
    if (faults.has(degradedSeq)) ambiguous.add(degradedSeq);
    votes.add(eventSeq);
    faults.add(degradedSeq);
  }
  for (const entry of journal.decisionOutcomes) {
    const { status, phase, eventSeq, degradedSeq, day, seat } = entry;
    if (
      status !== 'degraded' ||
      (phase !== 'DAY_VOTE' && phase !== 'DAY_VOTE_RUNOFF') ||
      entry.actionType !== 'VOTE' ||
      eventSeq === undefined ||
      degradedSeq === undefined ||
      ambiguous.has(eventSeq) ||
      ambiguous.has(degradedSeq) ||
      entry.speechSeq !== undefined ||
      entry.decisionSeq >= eventSeq ||
      eventSeq >= degradedSeq
    )
      continue;
    const vote = bySeq[eventSeq];
    const fault = bySeq[degradedSeq];
    if (
      vote?.event.type !== 'VOTE_CAST' ||
      fault?.event.type !== 'DEGRADED' ||
      vote.phase !== phase ||
      vote.day !== day ||
      fault.day !== day + 1 ||
      fault.phase !== 'NIGHT_WOLF_CHAT'
    )
      continue;
    const cast = vote.event.payload as GameEventMap['VOTE_CAST'];
    const mark = fault.event.payload as GameEventMap['DEGRADED'];
    if (
      cast.seat === seat &&
      mark.seat === seat &&
      mark.phase === phase &&
      mark.speechSeq === undefined &&
      vote.event.visibleTo === `self:${seat}` &&
      fault.event.visibleTo === vote.event.visibleTo &&
      entry.visibleTo === fault.event.visibleTo
    ) {
      days[degradedSeq] = day;
    }
  }
  return days;
}
