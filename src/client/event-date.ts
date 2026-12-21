import { dayLabel } from '@shared/phase-labels';
import type { ProjectedContext } from '@shared/project';

/** 只沿用当时可见的日期。旧片段可以由首个带日次的公告重新校准。 */
export type EventDate = { day: number | null; night?: boolean };

export function eventDate(
  previous: EventDate,
  event: ProjectedContext['publicEvents'][number],
): EventDate {
  const payload = event.payload as { day?: number; to?: string };
  const day =
    typeof payload.day === 'number' && Number.isInteger(payload.day) && payload.day > 0
      ? payload.day
      : null;
  if (event.type === 'GAME_STARTED') return { day: 1, night: true };
  if (event.type === 'SHERIFF_ELECTION_STARTED') return { day: day ?? 1, night: false };
  if (event.type === 'DAY_STARTED' || event.type === 'LAST_WORDS_STARTED')
    return { day: day ?? previous.day, night: false };
  if (
    event.type === 'NIGHT_STARTED' ||
    (event.type === 'PHASE_CHANGED' && payload.to === 'NIGHT_WOLF_CHAT')
  ) {
    const next = previous.day === null || previous.night ? previous.day : previous.day + 1;
    return { day: day ?? next, night: true };
  }
  if (event.type.startsWith('SHERIFF_') && event.type !== 'SHERIFF_ORDER_CHOSEN') {
    return { day: previous.day ?? 1, night: false };
  }
  return previous;
}

export function dateText(entry: EventDate): string {
  return entry.day === null ? '时间未知' : dayLabel(entry.day, entry.night ? 'NIGHT' : 'DAY');
}
