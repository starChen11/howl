import type { GameState, SeatId } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import { isVisibleTo } from '@shared/visibility';

import { characterLine, type VoiceLine } from './line';

const SPEECH_EVENT_TYPES = new Set(['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS', 'WOLF_CHAT_POSTED']);

export type VoiceEventRecord = {
  playerSeat: SeatId;
  events: readonly EventEnvelope[];
};

export type VoiceRequestResult =
  { ok: true; request: VoiceLine } | { ok: false; status: 400 | 403 | 404; message: string };

function currentPhaseForSeq(record: VoiceEventRecord, seq: number): string {
  let phase = 'DAY_SPEECH';
  for (const event of record.events) {
    if (event.seq >= seq) break;
    if (event.type === 'PHASE_CHANGED') {
      const to = (event.payload as { to?: unknown }).to;
      if (typeof to === 'string') phase = to;
    }
  }
  return phase;
}

/**
 * 将「该玩家可见的某条发言事件」变成 TTS 请求。只信事件本身，不信客户端文字。
 */
export function voiceSynthesisRequest(
  record: VoiceEventRecord,
  state: GameState,
  seq: number,
): VoiceRequestResult {
  const event = record.events.find((candidate) => candidate.seq === seq);
  if (event === undefined) return { ok: false, status: 404, message: '发言事件不存在' };
  if (!SPEECH_EVENT_TYPES.has(event.type)) {
    return { ok: false, status: 400, message: '该事件不能合成语音' };
  }
  const wolfChat = event.type === 'WOLF_CHAT_POSTED';
  const channelAllowed = wolfChat
    ? event.visibleTo === 'wolves' &&
      state.seats.some((seat) => seat.seat === record.playerSeat && seat.alive)
    : event.visibleTo === 'public';
  if (!channelAllowed || !isVisibleTo(event, record.playerSeat, state)) {
    return { ok: false, status: 403, message: '没有权限听到这条发言' };
  }
  const payload = event.payload as { seat?: number; text?: string };
  const speaker = payload.seat;
  if (typeof speaker !== 'number' || typeof payload.text !== 'string') {
    return { ok: false, status: 400, message: '该事件没有可播报的文本' };
  }
  if (speaker === record.playerSeat) {
    return { ok: false, status: 400, message: '玩家自己的发言不播报' };
  }
  const seat = state.seats.find((candidate) => candidate.seat === speaker);
  if (seat === undefined || seat.isPlayer || !payload.text.trim()) {
    return { ok: false, status: 400, message: '该发言没有可播报的 AI 席位或台词' };
  }
  const phase = wolfChat
    ? 'NIGHT_WOLF_CHAT'
    : event.type === 'LAST_WORDS'
      ? 'DAY_LAST_WORDS'
      : currentPhaseForSeq(record, seq);
  return {
    ok: true,
    request: characterLine(state.seed, seat.seat, payload.text, phase),
  };
}
