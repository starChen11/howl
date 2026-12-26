import type { EventEnvelope, GameEventMap } from '@shared/events';

import type { OutcomeCarrier } from '../ai/decision-outcome';

export type ActionJournal = Pick<OutcomeCarrier, 'gameId' | 'decisionOutcomes'>;
interface DatedEvent {
  event: EventEnvelope;
  phase: string;
  day: number;
}

/** enterNight 先公开入夜再内部换相，补位写在两者之后。只认本次转场的默认动作。 */
export function nightBoundaryAction(
  action: EventEnvelope | undefined,
  night: EventEnvelope | undefined,
  transition: EventEnvelope | undefined,
  fault: EventEnvelope,
) {
  if (
    !action ||
    action.visibleTo !== 'public' ||
    night?.type !== 'NIGHT_STARTED' ||
    transition?.type !== 'PHASE_CHANGED' ||
    fault.type !== 'DEGRADED' ||
    night.seq !== action.seq + 1 ||
    transition.seq !== night.seq + 1 ||
    fault.seq !== transition.seq + 1
  )
    return;
  const change = transition.payload as GameEventMap['PHASE_CHANGED'];
  const mark = fault.payload as GameEventMap['DEGRADED'];
  if (change.to !== 'NIGHT_WOLF_CHAT' || change.from !== mark.phase || mark.speechSeq !== undefined)
    return;
  if (
    mark.phase === 'DAY_BADGE_TRANSFER' &&
    fault.visibleTo === 'public' &&
    action.type === 'BADGE_DESTROYED' &&
    (action.payload as GameEventMap['BADGE_DESTROYED']).seat === mark.seat
  )
    return 'BADGE_TRANSFER';
  if (
    action.type !== 'HUNTER_SHOOT' ||
    (mark.phase !== 'NIGHT_HUNTER_SHOOT' && mark.phase !== 'DAY_HUNTER_SHOOT') ||
    fault.visibleTo !== (mark.phase === 'NIGHT_HUNTER_SHOOT' ? 'server' : 'public')
  )
    return;
  const shot = action.payload as GameEventMap['HUNTER_SHOOT'];
  if (shot.seat === mark.seat && shot.target === null) return 'HUNTER_SHOOT';
}

/** 只按同局且唯一指向原动作的账本校正真相日期。缺失、矛盾或重复时保留事件日。 */
export function actionFallbackDays(
  gameId: string,
  dated: readonly DatedEvent[],
  journal?: ActionJournal,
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
  const actions = new Set<number>();
  const faults = new Set<number>();
  const ambiguous = new Set<number>();
  for (const { eventSeq, degradedSeq } of journal.decisionOutcomes) {
    if (eventSeq === undefined || degradedSeq === undefined) continue;
    if (actions.has(eventSeq)) ambiguous.add(eventSeq);
    if (faults.has(degradedSeq)) ambiguous.add(degradedSeq);
    actions.add(eventSeq);
    faults.add(degradedSeq);
  }
  for (const entry of journal.decisionOutcomes) {
    const { status, phase, eventSeq, degradedSeq, day, seat } = entry;
    if (
      status !== 'degraded' ||
      eventSeq === undefined ||
      degradedSeq === undefined ||
      ambiguous.has(eventSeq) ||
      ambiguous.has(degradedSeq) ||
      entry.speechSeq !== undefined ||
      entry.decisionSeq >= eventSeq ||
      eventSeq >= degradedSeq
    )
      continue;
    const action = bySeq[eventSeq];
    const fault = bySeq[degradedSeq];
    if (
      !action ||
      fault?.event.type !== 'DEGRADED' ||
      action.day !== day ||
      fault.day !== day + 1 ||
      fault.phase !== 'NIGHT_WOLF_CHAT' ||
      entry.visibleTo !== fault.event.visibleTo
    )
      continue;
    const mark = fault.event.payload as GameEventMap['DEGRADED'];
    if (mark.seat !== seat || mark.phase !== phase || mark.speechSeq !== undefined) continue;
    if (phase === 'DAY_VOTE' || phase === 'DAY_VOTE_RUNOFF') {
      if (
        entry.actionType !== 'VOTE' ||
        action.phase !== phase ||
        action.event.type !== 'VOTE_CAST' ||
        (action.event.payload as GameEventMap['VOTE_CAST']).seat !== seat ||
        action.event.visibleTo !== `self:${seat}` ||
        entry.visibleTo !== action.event.visibleTo
      )
        continue;
    } else {
      const expectedPhase = phase === 'NIGHT_HUNTER_SHOOT' ? 'DAY_HUNTER_SHOOT' : phase;
      if (
        action.phase !== expectedPhase ||
        !entry.actionType ||
        nightBoundaryAction(
          action.event,
          bySeq[eventSeq + 1]?.event,
          bySeq[eventSeq + 2]?.event,
          fault.event,
        ) !== entry.actionType
      )
        continue;
    }
    days[degradedSeq] = day;
  }
  return days;
}
