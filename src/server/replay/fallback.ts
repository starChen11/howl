import {
  DEGRADATION_REASON_LABELS,
  degradationActionForPhase,
  degradationDetailText,
  degradationSummaryText,
  isKnownPhase,
  normalizeDegradationReason,
  type DegradationAction,
  type SpeechSource,
} from '@shared/degradation';
import type { Phase } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope, type GameEventMap } from '@shared/events';
import type { ReplayDegradation, TimelineEntry } from '@shared/replay';

import { resolveSpeechSources } from '../project/speech-source';
import { nightBoundaryAction } from './action-moment';
import { replayCalendar } from './calendar';

export interface ReplayMoment {
  day: number;
  phase: string;
}

function isValidSeat(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9;
}

function cleanText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function isSpeechSource(value: unknown): value is SpeechSource {
  return value === 'speaker' || value === 'system' || value === 'uncertain';
}

/** 同局且序号严格递增的正整数事件流，才允许跨事件建立关联。 */
export function hasValidOrder(events: readonly EventEnvelope[]): boolean {
  const gameId = events[0]?.gameId;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (
      event === undefined ||
      event.gameId !== gameId ||
      !Number.isInteger(event.seq) ||
      event.seq < 1 ||
      (index > 0 && event.seq <= (events[index - 1]?.seq ?? 0))
    ) {
      return false;
    }
  }
  return true;
}

/** 复用服务端来源解析器；损坏或混局的历史不建立任何跨事件关联。 */
export function resolveReplayEvents(events: readonly EventEnvelope[]): readonly EventEnvelope[] {
  if (hasValidOrder(events)) return resolveSpeechSources(events);
  return events.map((event) => {
    if (event.type !== 'DEGRADED') return event;
    const payload = event.payload as GameEventMap['DEGRADED'];
    if (payload.speechSeq === undefined) return event;
    const rest: GameEventMap['DEGRADED'] = { ...payload };
    delete rest.speechSeq;
    return { ...event, payload: rest };
  });
}

function speechTitle(type: EventEnvelope['type']): string {
  switch (type) {
    case 'SHERIFF_SPEECH':
      return '竞选发言';
    case 'LAST_WORDS':
      return '遗言';
    default:
      return '发言';
  }
}

export interface ReplayFallbackContext {
  resolved: readonly EventEnvelope[];
  moments: readonly ReplayMoment[];
  formatSpeechEntry(event: EventEnvelope, moment: ReplayMoment): TimelineEntry;
  formatDegradedEntry(raw: EventEnvelope, resolved: EventEnvelope, index: number): TimelineEntry;
}

/**
 * 统一解析复盘时间线的发言来源、降级归属、白名单原因与原日期阶段（RFC-010 AC-11/13 / RFC-026 AC-6）。
 */
export function analyzeReplayFallbacks(events: readonly EventEnvelope[]): ReplayFallbackContext {
  const validOrder = hasValidOrder(events);
  const resolved = resolveReplayEvents(events);
  const calendar = replayCalendar();
  const moments: ReplayMoment[] = [];
  const speechMoments: Partial<Record<number, ReplayMoment>> = {};
  const priorMomentAt: Partial<Record<number, ReplayMoment>> = {};
  let activeMoment: ReplayMoment | undefined;
  let priorMoment: ReplayMoment | undefined;

  for (let index = 0; index < resolved.length; index += 1) {
    const event = resolved[index];
    if (event === undefined) continue;
    const moment = calendar(event);
    moments.push(moment);

    if (event.type === 'DEGRADED') {
      if (priorMoment !== undefined) priorMomentAt[index] = priorMoment;
      continue;
    }

    if (validOrder && isSpeechEvent(event) && event.visibleTo === 'public') {
      speechMoments[event.seq] = moment;
    }
    if (activeMoment !== undefined && activeMoment.phase !== moment.phase) {
      priorMoment = activeMoment;
    }
    activeMoment = moment;
  }

  const degradedBySpeechSeq: Partial<Record<number, number>> = {};
  if (validOrder) {
    for (const event of resolved) {
      if (event.type !== 'DEGRADED') continue;
      const speechSeq = (event.payload as GameEventMap['DEGRADED']).speechSeq;
      if (
        speechSeq !== undefined &&
        speechMoments[speechSeq] !== undefined &&
        degradedBySpeechSeq[speechSeq] === undefined
      ) {
        degradedBySpeechSeq[speechSeq] = event.seq;
      }
    }
  }

  function formatSpeechEntry(event: EventEnvelope, moment: ReplayMoment): TimelineEntry {
    const payload = event.payload as Record<string, unknown>;
    const seat = String(payload['seat']);
    const text = String(payload['text']);
    const title = speechTitle(event.type);
    const source = isSpeechSource(payload['speechSource']) ? payload['speechSource'] : undefined;
    const degradedSeq = source === 'system' ? degradedBySpeechSeq[event.seq] : undefined;

    const lineText =
      source === 'system'
        ? `系统代发（${seat} 号本轮${title}，未收到本人表态）：${text}`
        : source === 'uncertain'
          ? `${seat} 号${title}（来源存疑）：${text}`
          : `${seat} 号${title}：${text}`;

    const entry: TimelineEntry = {
      seq: event.seq,
      day: moment.day,
      phase: moment.phase,
      text: lineText,
    };
    if (source !== undefined) entry.speechSource = source;
    if (degradedSeq !== undefined) entry.degradedSeq = degradedSeq;
    return entry;
  }

  function formatDegradedEntry(
    raw: EventEnvelope,
    resolvedEvent: EventEnvelope,
    index: number,
  ): TimelineEntry {
    const fallbackMoment = moments[index] ?? { day: 1, phase: 'NIGHT_WOLF_CHAT' };
    const rawPayload = raw.payload as Record<string, unknown>;
    const payload = resolvedEvent.payload as Record<string, unknown>;
    const rawSeat = payload['seat'];
    const seat = isValidSeat(rawSeat) ? rawSeat : undefined;
    const reason = normalizeDegradationReason(payload['reason']);
    const reasonLabel = DEGRADATION_REASON_LABELS[reason];
    const rawSpeechSeq = rawPayload['speechSeq'];
    const rawFallback = cleanText(rawPayload['fallbackText']);
    const resolvedSeqCandidate = payload['speechSeq'];
    const speechSeq =
      validOrder &&
      typeof resolvedSeqCandidate === 'number' &&
      Number.isInteger(resolvedSeqCandidate) &&
      resolvedSeqCandidate > 0 &&
      speechMoments[resolvedSeqCandidate] !== undefined
        ? resolvedSeqCandidate
        : undefined;
    const linkedMoment = speechSeq === undefined ? undefined : speechMoments[speechSeq];

    const payloadPhase = payload['phase'];
    const knownPhase: Phase | undefined =
      linkedMoment !== undefined &&
      isKnownPhase(linkedMoment.phase) &&
      degradationActionForPhase(linkedMoment.phase) === 'speech'
        ? linkedMoment.phase
        : isKnownPhase(payloadPhase) && degradationActionForPhase(payloadPhase) !== 'unknown'
          ? payloadPhase
          : undefined;

    const action: DegradationAction =
      speechSeq !== undefined
        ? 'speech'
        : knownPhase !== undefined
          ? degradationActionForPhase(knownPhase)
          : 'unknown';

    const source: Extract<SpeechSource, 'system' | 'uncertain'> | undefined =
      action === 'speech'
        ? speechSeq !== undefined
          ? 'system'
          : 'uncertain'
        : rawSpeechSeq !== undefined || rawFallback !== undefined
          ? 'uncertain'
          : undefined;

    const fallbackText =
      action === 'speech'
        ? cleanText(payload['fallbackText'])
        : action === 'unknown' && source === 'uncertain'
          ? rawFallback
          : undefined;

    let day = fallbackMoment.day;
    let phase = fallbackMoment.phase;
    let degradationPhase = knownPhase;
    if (linkedMoment !== undefined) {
      day = linkedMoment.day;
      phase = linkedMoment.phase;
    } else if (knownPhase !== undefined) {
      const beforeNight =
        validOrder &&
        knownPhase === 'NIGHT_HUNTER_SHOOT' &&
        nightBoundaryAction(events[index - 3], events[index - 2], events[index - 1], raw) ===
          'HUNTER_SHOOT'
          ? moments[index - 3]
          : undefined;
      if (
        knownPhase === 'NIGHT_HUNTER_SHOOT' &&
        (fallbackMoment.phase === 'DAY_HUNTER_SHOOT' || beforeNight?.phase === 'DAY_HUNTER_SHOOT')
      ) {
        day = beforeNight?.day ?? day;
        phase = 'DAY_HUNTER_SHOOT';
        degradationPhase = 'DAY_HUNTER_SHOOT';
      } else if (knownPhase === fallbackMoment.phase) {
        phase = knownPhase;
      } else {
        const prior = priorMomentAt[index];
        if (prior !== undefined && prior.phase === knownPhase) {
          day = prior.day;
        }
        phase = knownPhase;
      }
    }

    if (seat === undefined) {
      return {
        seq: resolvedEvent.seq,
        day,
        phase,
        text: `未知席位降级（动作未知）：${reasonLabel}，具体处理方式无法核实`,
      };
    }

    const copyInput = {
      seat,
      action,
      reason,
      ...(source === undefined ? {} : { source }),
      ...(fallbackText === undefined ? {} : { fallbackText }),
    };
    const detail = degradationDetailText(copyInput);
    const text = degradationSummaryText(copyInput);
    const degradation: ReplayDegradation = {
      seat,
      action,
      reason,
      reasonLabel,
      detail,
      ...(source === undefined ? {} : { source }),
      ...(speechSeq === undefined ? {} : { speechSeq }),
      ...(fallbackText === undefined ? {} : { fallbackText }),
      ...(degradationPhase === undefined ? {} : { phase: degradationPhase }),
    };

    return {
      seq: resolvedEvent.seq,
      day,
      phase,
      text,
      degradation,
    };
  }

  return { resolved, moments, formatSpeechEntry, formatDegradedEntry };
}
