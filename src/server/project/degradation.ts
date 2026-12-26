import { isKnownPhase, isPublicSpeechPhase, normalizeDegradationReason } from '@shared/degradation';
import type { EventEnvelope, GameEventMap } from '@shared/events';

/** 在来源配对和观察者鉴权之后调用。投影和 SSE 共用同一字段清单，不带内部游标和原始诊断。 */
export function visibleDegradation(event: EventEnvelope) {
  const raw = event.payload as GameEventMap['DEGRADED'];
  const phase = isKnownPhase(raw.phase) ? raw.phase : undefined;
  const speech = isPublicSpeechPhase(phase);
  return {
    seat: raw.seat,
    ...(raw.reason === undefined ? {} : { reason: normalizeDegradationReason(raw.reason) }),
    ...(phase === undefined ? {} : { phase }),
    ...(speech && typeof raw.fallbackText === 'string' ? { fallbackText: raw.fallbackText } : {}),
    ...(speech &&
    typeof raw.speechSeq === 'number' &&
    Number.isSafeInteger(raw.speechSeq) &&
    raw.speechSeq > 0
      ? { speechSeq: raw.speechSeq }
      : {}),
  };
}
