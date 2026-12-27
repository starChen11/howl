import { degradationReasonLabel } from '@shared/degradation';
import { SEAT_IDS } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope, type GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import type { StreamState } from './use-stream';
import { isPublicSpeechFallbackStream, isSameGameEvent, isValidSpeechSource } from './voice-source';

export interface SpeechLine {
  id: number;
  seat: number;
  text: string;
  /** 中性过麦记录；不作为原话、代发、语音或定位目标。 */
  kind?: 'speech' | 'skip';
  degraded?: boolean;
  speechSource?: GameEventMap['SPEECH']['speechSource'];
  /** 竞选发言、遗言等阶段标签。 */
  tag?: string;
  /** 这条消息发生的第几天或第几夜。 */
  when?: string;
}

/** 未提交的实时 SSE 流式发言在 SpeechFeed 中的临时行 ID（用于舞台去重）。 */
export const LIVE_STREAM_LINE_ID = 1_000_000;

function isPublicEvent(event: EventEnvelope): boolean {
  return (event.visibleTo as string | undefined) === undefined || event.visibleTo === 'public';
}

function isSkippedSpeechEvent(event: EventEnvelope): boolean {
  return (
    event.type === 'LAST_WORDS_SKIPPED' ||
    event.type === 'SHERIFF_SPEECH_SKIPPED' ||
    event.type === 'SPEECH_SKIPPED'
  );
}

function visibleSeatOf(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const seat = (payload as { seat?: unknown }).seat;
  return SEAT_IDS.find((id) => id === seat) ?? null;
}

function skipLineText(type: 'SPEECH_SKIPPED' | 'SHERIFF_SPEECH_SKIPPED', seat: number): string {
  return type === 'SHERIFF_SPEECH_SKIPPED' ? `${seat} 号跳过竞选发言` : `${seat} 号过麦`;
}

export function buildSpeechLines(
  safeView: ProjectedContext | null,
  eventTimes: Map<number, string>,
  stream: StreamState,
  gameId?: string,
): SpeechLine[] {
  if (safeView === null) return [];
  const committed: SpeechLine[] = [];
  const bySeq = new Map<number, SpeechLine>();
  const seenSeqs = new Set<number>();
  // 旧公告可能在同席的下一段同文之后才到。已有来源存疑的候选时，
  // 不能用最近的座号和正文覆盖投影，也不能把公告另添为一条原话。
  const ambiguous = (seat: number, before: number) =>
    committed.some(
      (line) =>
        line.kind !== 'skip' &&
        line.seat === seat &&
        line.id < before &&
        line.speechSource === 'uncertain',
    );
  const publicEvents: EventEnvelope[] = [];
  for (const event of safeView.publicEvents) {
    if (!isPublicEvent(event) || !isSameGameEvent(event, gameId)) continue;
    publicEvents.push(event);
    const previous = committed.at(-1);
    if (event.type === 'DEGRADED') {
      const fault = event.payload as GameEventMap['DEGRADED'];
      if (fault.speechSeq !== undefined) {
        const target = bySeq.get(fault.speechSeq);
        if (
          target !== undefined &&
          target.speechSource === undefined &&
          target.seat === fault.seat &&
          event.seq > target.id
        ) {
          if (fault.fallbackText === undefined || fault.fallbackText === target.text) {
            target.speechSource = 'system';
            target.degraded = true;
          } else {
            target.speechSource = 'uncertain';
          }
        }
        continue;
      }
      // 旧版未关联的故障只能提示存疑，不能把同席同文认作系统代发。
      if (
        previous &&
        previous.kind !== 'skip' &&
        previous.speechSource === undefined &&
        previous.text === fault.fallbackText &&
        previous.seat === fault.seat &&
        !ambiguous(fault.seat, event.seq)
      ) {
        previous.degraded = true;
      }
      continue;
    }
    if (event.type === 'SPEECH_SKIPPED' || event.type === 'SHERIFF_SPEECH_SKIPPED') {
      if (seenSeqs.has(event.seq)) continue;
      const seat = visibleSeatOf(event.payload);
      if (seat === null) continue;
      const when = eventTimes.get(event.seq);
      const line: SpeechLine = {
        id: event.seq,
        seat,
        kind: 'skip',
        text: skipLineText(event.type, seat),
        ...(when === undefined ? {} : { when }),
      };
      committed.push(line);
      seenSeqs.add(event.seq);
      continue;
    }
    if (!isSpeechEvent(event) || previous?.id === event.seq || seenSeqs.has(event.seq)) continue;
    const { seat, text, speechSource } = event.payload as GameEventMap['SPEECH'];
    const validSource = isValidSpeechSource(speechSource) ? speechSource : undefined;
    const when = eventTimes.get(event.seq);
    const line: SpeechLine = {
      id: event.seq,
      seat,
      text,
      ...(when === undefined ? {} : { when }),
      ...(event.type === 'SHERIFF_SPEECH'
        ? { tag: '竞选发言' }
        : event.type === 'LAST_WORDS'
          ? { tag: '遗言' }
          : {}),
      ...(validSource === undefined ? {} : { speechSource: validSource }),
      ...(validSource === 'system' ? { degraded: true } : {}),
    };
    committed.push(line);
    bySeq.set(line.id, line);
    seenSeqs.add(line.id);
  }
  // 过麦没有 done 帧。投影可能先于订阅状态更新一帧，已落盘的跳过或非同席占用优先。
  if (
    stream.phase === 'speaking' &&
    stream.speechId !== null &&
    publicEvents.some(
      (event) =>
        event.seq === stream.speechId &&
        (isSkippedSpeechEvent(event) ||
          !isSpeechEvent(event) ||
          (event.payload as { seat?: number }).seat !== stream.seat),
    )
  ) {
    return committed;
  }
  const notice = stream.phase === 'degraded';
  const liveText = notice
    ? isPublicSpeechFallbackStream(stream)
      ? stream.fallbackText
      : null
    : stream.phase === 'speaking' || stream.phase === 'done'
      ? stream.text
      : null;
  if (!liveText?.trim()) return committed;
  // 已有投影优先。新版公告按原发言序号折叠，不能把公告自身的序号当成发言序号。
  const linked = notice ? stream.fallbackSpeechSeq : null;
  if (
    notice &&
    linked === null &&
    stream.lastId !== null &&
    (publicEvents.some((e) => e.seq === stream.lastId && e.type === 'DEGRADED') ||
      (stream.seat !== null && ambiguous(stream.seat, stream.lastId)))
  )
    return committed;
  const source = notice
    ? linked === null
      ? undefined
      : 'system'
    : isValidSpeechSource(stream.speechSource)
      ? stream.speechSource
      : undefined;
  const speechId = linked ?? stream.speechId;
  if (
    speechId !== null &&
    publicEvents.some((event) => event.seq === speechId && isSkippedSpeechEvent(event))
  ) {
    return committed;
  }
  const prior = (line: SpeechLine) =>
    line.kind !== 'skip' && (stream.lastId === null || line.id < stream.lastId);
  const current = speechId !== null ? bySeq.get(speechId) : committed.filter(prior).at(-1);
  if (
    current?.seat === stream.seat &&
    (linked !== null || (speechId !== null && !notice) || current.text === liveText)
  ) {
    if (current.speechSource === undefined) {
      if (linked !== null) {
        if (current.text === liveText) {
          current.speechSource = 'system';
          current.degraded = true;
        } else {
          current.speechSource = 'uncertain';
        }
      } else {
        if (source !== undefined) current.speechSource = source;
        if (source === 'system' || (notice && source === undefined)) current.degraded = true;
      }
    }
    return committed;
  }
  const liveLine: SpeechLine = {
    id: LIVE_STREAM_LINE_ID,
    seat: stream.seat ?? 0,
    text: liveText,
    ...(source === undefined ? {} : { speechSource: source }),
    ...(notice || source === 'system' ? { degraded: true } : {}),
  };
  return [...committed, liveLine];
}

export function buildWolfLines(
  safeView: ProjectedContext | null,
  eventTimes: Map<number, string>,
  gameId?: string,
): SpeechLine[] {
  if (safeView === null || safeView.self.role !== 'wolf') return [];
  const lines: SpeechLine[] = [];
  const seen = new Set<number>();
  for (const event of safeView.privateEvents) {
    if (event.visibleTo !== 'wolves' || !isSameGameEvent(event, gameId) || seen.has(event.seq)) {
      continue;
    }
    if (event.type === 'WOLF_CHAT_POSTED') {
      const payload = event.payload as { seat: number; text: string };
      seen.add(event.seq);
      lines.push({
        id: event.seq,
        seat: payload.seat,
        text: payload.text,
        when: eventTimes.get(event.seq) ?? '',
        tag: '狼队讨论',
      });
      continue;
    }
    if (event.type === 'DEGRADED') {
      const payload = event.payload as GameEventMap['DEGRADED'];
      if (payload.phase !== 'NIGHT_WOLF_CHAT') continue;
      seen.add(event.seq);
      lines.push({
        id: event.seq,
        seat: payload.seat,
        text: `${payload.seat} 号讨论补位（${degradationReasonLabel(payload.reason)}），系统按规则继续。`,
        when: eventTimes.get(event.seq) ?? '',
        tag: '狼队讨论',
        speechSource: 'system',
        degraded: true,
      });
    }
  }
  return lines;
}
