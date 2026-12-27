import { SEAT_IDS, type SeatId } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope } from '@shared/events';

import { isPlayableSpeechSource, isSameGameEvent, resolvedSpeechSource } from './voice-source';

export function isPublicPanelEvent(event: EventEnvelope): boolean {
  return (event.visibleTo as string | undefined) === undefined || event.visibleTo === 'public';
}

/**
 * 核实单条公开发言是否为可确认的席位非空原话（RFC-036 §2.2 / CR-032）。
 *
 * 复用既有 `resolvedSpeechSource`：系统代发、来源存疑、非法来源与空白正文均返回 null；
 * 兼容旧有无标记记录时遵循既有来源解析。
 */
export function verifiedPublicSpeech(
  event: EventEnvelope,
  publicEvents: readonly EventEnvelope[],
  gameId?: string,
  requireExplicitPublic = false,
): { seq: number; seat: SeatId; text: string } | null {
  if (!isSameGameEvent(event, gameId) || !isSpeechEvent(event)) return null;
  if (requireExplicitPublic ? event.visibleTo !== 'public' : !isPublicPanelEvent(event)) {
    return null;
  }
  if (typeof event.payload !== 'object' || event.payload === null) return null;
  const { seat, text } = event.payload as { seat?: unknown; text?: unknown };
  const speaker = SEAT_IDS.find((id) => id === seat);
  if (speaker === undefined || typeof text !== 'string' || text.trim() === '') return null;
  const source = resolvedSpeechSource(event, publicEvents, gameId);
  if (!isPlayableSpeechSource(source)) return null;
  return { seq: event.seq, seat: speaker, text };
}

/**
 * 公开票型（放逐 / 警长唱票）的投前原话锚点（RFC-036 §2.2）。
 *
 * 定位该票型事件之前最近一条可确认是席位所说的非空公开发言，跳过代发与来源存疑记录；
 * 找不到时返回 null。直接查询原记录与非票型锚点不由本函数改变。
 */
export function voteSpeechAnchor(
  publicEvents: readonly EventEnvelope[],
  voteSeq: number,
  gameId?: string,
): number | null {
  let anchor: number | null = null;
  for (const event of publicEvents) {
    if (event.seq >= voteSeq) continue;
    if (verifiedPublicSpeech(event, publicEvents, gameId) !== null) {
      if (anchor === null || event.seq > anchor) anchor = event.seq;
    }
  }
  return anchor;
}
