import type { GameState, SeatId } from '@shared/domain';
import type { Claim, EventEnvelope, SpeechPayload } from '@shared/events';
import { isVisibleTo } from '@shared/visibility';

import { resolveSpeechSources } from '../project/speech-source';
import { voiceDirection } from './direction';

const SPEECH_EVENT_TYPES = new Set(['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS', 'WOLF_CHAT_POSTED']);

export type VoiceEventRecord = {
  playerSeat: SeatId;
  events: readonly EventEnvelope[];
};

export type VoiceRequestResult =
  | { ok: true; request: { text: string; voiceId: string; instruction: string } }
  | { ok: false; status: 400 | 403 | 404; message: string };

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

function claimNear(record: VoiceEventRecord, seq: number, seat: SeatId): Claim | undefined {
  for (const event of record.events) {
    if (event.seq <= seq || event.type !== 'AI_THOUGHT') continue;
    const payload = event.payload as { seat?: number; claim?: Claim };
    if (payload.seat === seat) return payload.claim;
  }
  return undefined;
}

/**
 * 将「该玩家可见的某条发言事件」变成 TTS 请求。只信事件本身，不信客户端文字。
 */
export function voiceSynthesisRequest(
  record: VoiceEventRecord,
  state: GameState,
  seq: number,
  packedVoiceId: string,
): VoiceRequestResult {
  const events = resolveSpeechSources(record.events);
  const event = events.find((candidate) => candidate.seq === seq);
  if (event === undefined) return { ok: false, status: 404, message: '发言事件不存在' };
  if (!SPEECH_EVENT_TYPES.has(event.type)) {
    return { ok: false, status: 400, message: '该事件不能合成语音' };
  }
  if (!isVisibleTo(event, record.playerSeat, state)) {
    return { ok: false, status: 403, message: '没有权限听到这条发言' };
  }
  const payload = event.payload as Partial<SpeechPayload>;
  const speaker = payload.seat;
  if (typeof speaker !== 'number' || typeof payload.text !== 'string') {
    return { ok: false, status: 400, message: '该事件没有可播报的文本' };
  }
  if (payload.speechSource === 'system') {
    return { ok: false, status: 400, message: '系统代发不合成角色语音' };
  }
  if (payload.speechSource === 'uncertain') {
    return { ok: false, status: 400, message: '来源存疑的发言不合成角色语音' };
  }
  if (speaker === record.playerSeat) {
    return { ok: false, status: 400, message: '玩家自己的发言不播报' };
  }
  const speakerSeat: SeatId = speaker;
  const seat = state.seats.find((candidate) => candidate.seat === speaker);
  if (seat?.personaId === undefined || seat.personaId === null) {
    return { ok: false, status: 400, message: '该发言没有音色档案' };
  }
  if (packedVoiceId.trim() === '') {
    return { ok: false, status: 400, message: '该发言没有音色档案' };
  }
  // RFC-029 / CR-028：有效声线包 + env 的 10 条映射是唯一选择来源；没有旧人格声线降级。
  const voiceId = packedVoiceId;
  const phase = currentPhaseForSeq(record, seq);
  const claim = claimNear(record, seq, speakerSeat);
  const instruction = voiceDirection({
    personaId: seat.personaId,
    phase,
    ...(claim === undefined ? {} : { claim }),
  });
  return {
    ok: true,
    request: { text: payload.text, voiceId, instruction },
  };
}
