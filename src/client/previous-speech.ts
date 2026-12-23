import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import { eventDate, type EventDate } from './event-date';

export interface PreviousSpeech {
  seq: number;
  seat: SeatId;
  text: string;
}

function round(phase: unknown) {
  switch (phase) {
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_PK':
    case 'DAY_PK_SPEECH':
    case 'DAY_LAST_WORDS':
      return phase;
    case 'DAY_SHERIFF_FINAL_SPEECH':
    case 'DAY_SPEECH':
      return 'DAY_SPEECH';
    default:
      return null;
  }
}

// 同一类发言事件可能跨轮复用。旧记录中若没有阶段切换，就以公开的开场、唱票为界。
function boundary(event: EventEnvelope) {
  switch (event.type) {
    case 'PHASE_CHANGED':
      return round((event.payload as { to?: unknown }).to);
    case 'DAY_STARTED':
    case 'SHERIFF_ORDER_CHOSEN':
      return 'DAY_SPEECH';
    case 'SHERIFF_ELECTION_STARTED':
    case 'SHERIFF_CANDIDATES':
      return 'DAY_SHERIFF_SPEECH';
    case 'SHERIFF_VOTE_REVEALED':
      return 'DAY_SHERIFF_PK';
    case 'VOTE_REVEALED':
      return 'DAY_PK_SPEECH';
    case 'LAST_WORDS_STARTED':
      return 'DAY_LAST_WORDS';
    case 'NIGHT_STARTED':
      return null;
    default:
      return undefined;
  }
}

/** RFC-036 §2.2 · 只读本人已经看到的公开原话，不能用播放队列或未完稿的台词补空。 */
export function previousSpeech({
  day,
  phase,
  publicEvents,
}: Pick<ProjectedContext, 'day' | 'phase' | 'publicEvents'>): PreviousSpeech | null {
  const target = round(phase);
  if (target === null) return null;
  const type =
    target === 'DAY_LAST_WORDS'
      ? 'LAST_WORDS'
      : target === 'DAY_SHERIFF_PK' || target === 'DAY_SHERIFF_SPEECH'
        ? 'SHERIFF_SPEECH'
        : 'SPEECH';
  let date: EventDate = { day: null };
  let active = false;
  let previous: PreviousSpeech | null = null;
  const visible = publicEvents.filter((event) => event.visibleTo === 'public');
  for (const event of visible.sort((a, b) => a.seq - b.seq)) {
    if (typeof event.payload !== 'object' || event.payload === null) continue;
    date = eventDate(date, event);
    const next = boundary(event);
    if (next !== undefined) {
      const continuing =
        event.type === 'PHASE_CHANGED' &&
        (event.payload as { to?: unknown }).to === 'DAY_SHERIFF_FINAL_SPEECH';
      active = next === target;
      if (!active || !continuing) previous = null;
    }
    if (!active || date.day !== day || date.night || event.type !== type) continue;
    const { seat, text } = event.payload as { seat?: unknown; text?: unknown };
    const speaker = SEAT_IDS.find((id) => id === seat);
    if (speaker !== undefined && typeof text === 'string' && text.trim() !== '') {
      previous = { seq: event.seq, seat: speaker, text };
    }
  }
  return previous;
}
