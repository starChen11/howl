import type { EventEnvelope } from '@shared/events';

/** 回放完整事件时以实际昼夜分界归档。分配身份单独标作开局。 */
export function replayCalendar() {
  let day = 1;
  let phase = 'NIGHT_WOLF_CHAT';
  let daylight = false;
  const enterNight = (date?: number) => {
    if (date !== undefined) day = date;
    else if (daylight) day++;
    daylight = false;
    phase = 'NIGHT_WOLF_CHAT';
  };

  return (event: EventEnvelope) => {
    const payload = event.payload as { day?: number; to?: string };
    const date =
      typeof payload.day === 'number' && Number.isInteger(payload.day) && payload.day > 0
        ? payload.day
        : undefined;
    if (event.type === 'DAY_STARTED' || event.type === 'SHERIFF_ELECTION_STARTED') {
      day = date ?? day;
      daylight = true;
      phase = event.type === 'DAY_STARTED' ? 'DAY_ANNOUNCE' : 'DAY_SHERIFF_SIGNUP';
    } else if (event.type === 'LAST_WORDS_STARTED') {
      day = date ?? day;
      daylight = true;
      phase = 'DAY_LAST_WORDS';
    } else if (event.type === 'NIGHT_STARTED') {
      enterNight(date);
    } else if (event.type === 'PHASE_CHANGED' && payload.to) {
      phase = payload.to;
      if (phase === 'NIGHT_WOLF_CHAT') enterNight();
      else if (phase.startsWith('DAY_')) daylight = true;
      // 首夜出局的玩家说完遗言再开枪，内部仍叫 NIGHT_HUNTER_SHOOT。后续死亡沿用实际日期。
      else if (phase === 'NIGHT_HUNTER_SHOOT' && daylight) phase = 'DAY_HUNTER_SHOOT';
    }
    return { day, phase };
  };
}
