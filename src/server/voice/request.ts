import type { GameState, SeatId } from '@shared/domain';
import type { Claim, EventEnvelope } from '@shared/events';
import { isVisibleTo } from '@shared/visibility';

import { voiceDirection } from './direction';
import { voiceProfileForPersona } from './profiles';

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

function otherClaimsNear(
  record: VoiceEventRecord,
  seq: number,
  speakerSeat: SeatId,
  phase: string,
): { seat: number; claim: Claim }[] {
  const claims: { seat: number; claim: Claim }[] = [];
  for (const event of record.events) {
    if (event.seq >= seq || event.type !== 'AI_THOUGHT') continue;
    const payload = event.payload as { seat?: number; claim?: Claim; phase?: string };
    if (
      typeof payload.seat !== 'number' ||
      payload.seat === speakerSeat ||
      payload.claim === undefined ||
      payload.phase !== phase
    ) {
      continue;
    }
    claims.push({ seat: payload.seat, claim: payload.claim });
  }
  // 只要当前阶段最近的声明，避免很久以前的对话持续改变这一句的语气。
  return claims.slice(-8);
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
  if (!isVisibleTo(event, record.playerSeat, state)) {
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
  const speakerSeat = speaker as SeatId;
  const seat = state.seats.find((candidate) => candidate.seat === speaker);
  if (seat?.personaId === undefined || seat.personaId === null) {
    return { ok: false, status: 400, message: '该发言没有音色档案' };
  }
  const profile = voiceProfileForPersona(seat.personaId);
  const phase = currentPhaseForSeq(record, seq);
  const claim = claimNear(record, seq, speakerSeat);
  const instruction = voiceDirection({
    personaId: seat.personaId,
    phase,
    speakerSeat,
    otherClaims: otherClaimsNear(record, seq, speakerSeat, phase),
    ...(claim === undefined ? {} : { claim }),
  });
  return {
    ok: true,
    request: { text: payload.text, voiceId: profile.id, instruction },
  };
}
