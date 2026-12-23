import type { Phase, SeatId } from '@shared/domain';
import type {
  EventEnvelope,
  GameEventMap,
  SpeechPayload,
  SPEECH_EVENT_TYPES,
} from '@shared/events';
import { isSpeechEvent } from '@shared/events';

type SpeechType = (typeof SPEECH_EVENT_TYPES)[number];
type Fault = GameEventMap['DEGRADED'];
type Speech = EventEnvelope<SpeechType, SpeechPayload>;
type Candidate = { event: Speech; phase: Phase; index: number };
type Round = Partial<Record<SeatId, Candidate>>;

function expectedSpeech(phase: string | undefined): SpeechType | undefined {
  switch (phase) {
    case 'DAY_SPEECH':
    case 'DAY_PK_SPEECH':
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return 'SPEECH';
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_PK':
      return 'SHERIFF_SPEECH';
    case 'DAY_LAST_WORDS':
      return 'LAST_WORDS';
    default:
      return undefined;
  }
}

function publicSpeech(
  event: EventEnvelope | undefined,
  phase: Phase,
  index: number,
): Candidate | undefined {
  if (!event || event.visibleTo !== 'public' || event.type !== expectedSpeech(phase)) return;
  return { event: event as Speech, phase, index };
}

/**
 * 旧版 submit 后追加降级，其间引擎可能自动转场。更早版本有先写降级再写
 * SPEECH 的成对记录。只检查这两种写入窗口，不能跨过其他操作反查同文。
 */
function legacyCandidates(
  marker: EventEnvelope,
  index: number,
  fault: Fault,
  previous?: Candidate,
  next?: Candidate,
): Candidate[] {
  const matches: Candidate[] = [];
  if (
    previous &&
    previous.event.gameId === marker.gameId &&
    previous.event.payload.seat === fault.seat &&
    (fault.phase === undefined
      ? previous.event.payload.text === fault.fallbackText
      : fault.phase === previous.phase)
  ) {
    matches.push(previous);
  }
  if (
    next &&
    next.event.type === 'SPEECH' &&
    next.event.seq - marker.seq === next.index - index &&
    next.event.gameId === marker.gameId &&
    next.event.ts === marker.ts &&
    next.event.payload.seat === fault.seat &&
    next.event.payload.text === fault.fallbackText
  ) {
    matches.push(next);
  }
  return matches;
}

/** 迟到或互相矛盾的公开凭据只能阻止误引，不能据此认定代发。 */
function suspectCandidate(
  fault: Fault,
  target: Candidate | undefined,
  round: Round,
  prior: Round,
): Candidate | undefined {
  if (fault.phase === undefined) return;
  const candidates = [round[fault.seat], prior[fault.seat]];
  return (
    candidates.find((entry) => entry?.phase === fault.phase) ??
    candidates.find((entry) => entry === target)
  );
}

/**
 * 只使用公开发言及其公开凭据。新记录上的来源优先，原始日志保持只读。
 * 旧版缺少阶段时，只有可核验的带短句的老式发言故障才能恢复阶段。
 * 输入是同局完整前缀，先解析来源再按 excludeSeq 隐去单条，避免恢复错误引述。
 */
export function resolveSpeechSources(events: readonly EventEnvelope[]): readonly EventEnvelope[] {
  if (!events.some((event) => event.type === 'DEGRADED')) return events;
  const result = events.slice();
  const speeches: Partial<Record<number, Candidate>> = {};
  // 每席在同一发言阶段只有一个轮次。保存到该轮的直接转场结束，
  // 让另一席先开口不会清空候选。明确的跨轮引用仍由 speeches 核实。
  let round: Round = {};
  let prior: Round = {};
  let phase: Phase = 'LOBBY';
  let previous: Candidate | undefined;
  let followingIndex = 0;

  for (const [index, event] of events.entries()) {
    if (event.type === 'PHASE_CHANGED') {
      // 一次行动只能直接推进一次。跨过下一轮后不再用旧写入窗口配对。
      if (previous?.phase !== phase) previous = undefined;
      prior = round;
      round = {};
      phase = (event.payload as GameEventMap['PHASE_CHANGED']).to;
      continue;
    }
    // 最后一条放逐遗言可能在同一次提交中产出入夜公告，再推进阶段。
    if (event.type === 'NIGHT_STARTED' && previous?.phase === 'DAY_LAST_WORDS') continue;
    if (event.type === 'GAME_STARTED') phase = 'NIGHT_WOLF_CHAT';
    if (isSpeechEvent(event)) {
      previous = publicSpeech(event, phase, index);
      if (previous) {
        speeches[event.seq] = previous;
        round[previous.event.payload.seat] = previous;
      }
      continue;
    }
    if (event.type === 'DAY_STARTED' || event.type === 'NIGHT_STARTED') {
      prior = {};
      round = {};
    }
    if (event.type !== 'DEGRADED') {
      if (event.visibleTo === 'public') previous = undefined;
      continue;
    }

    const fault = event.payload as Fault;
    const { speechSeq, ...details } = fault;
    // 不把未经证实的引用交给下游。私密故障不能改变下一个公开标记的配对窗口。
    if (speechSeq !== undefined) result[index] = { ...event, payload: details };
    if (event.visibleTo !== 'public') continue;
    const legacy =
      fault.phase === undefined &&
      speechSeq === undefined &&
      fault.reason === 'model-error' &&
      Boolean(fault.fallbackText);
    if (!legacy && !expectedSpeech(fault.phase)) continue;

    // 先写凭据的旧版本也不能由夹入的隐藏故障决定署名。只跳过诊断，
    // 真实操作仍是边界。游标单向移动，连续故障不会重复扫描同一段。
    let next: Candidate | undefined;
    if (legacy) {
      followingIndex = Math.max(followingIndex, index + 1);
      while (events[followingIndex]?.type === 'DEGRADED') {
        const other = events[followingIndex];
        if (other?.visibleTo === 'public' && expectedSpeech((other.payload as Fault).phase)) break;
        followingIndex++;
      }
      next = publicSpeech(events[followingIndex], phase, followingIndex);
    }

    const target =
      speechSeq !== undefined && Number.isSafeInteger(speechSeq) ? speeches[speechSeq] : undefined;
    const validTarget =
      target &&
      target.event.gameId === event.gameId &&
      target.event.seq < event.seq &&
      target.phase === fault.phase &&
      target.event.payload.seat === fault.seat
        ? target
        : undefined;
    const candidates = validTarget
      ? [validTarget]
      : legacyCandidates(event, index, fault, previous, next);
    // 无阶段且无法关联的记录只有服务端能读，不能打断其他席位的公开配对。
    if (!legacy) previous = undefined;
    const suspect =
      candidates.length === 0 ? suspectCandidate(fault, target, round, prior) : undefined;
    if (suspect) candidates.push(suspect);
    for (const candidate of candidates) {
      const { event: original, phase: originalPhase } = candidate;
      const { speechSource, text } = original.payload;
      if (speechSource === 'speaker' || speechSource === 'uncertain') continue;
      const verified =
        !suspect &&
        candidates.length === 1 &&
        (validTarget !== undefined
          ? fault.fallbackText === undefined || fault.fallbackText === text
          : speechSeq === undefined && fault.fallbackText === text && text.length > 0);
      if (speechSource === undefined && (verified || result[candidate.index] === original)) {
        result[candidate.index] = {
          ...original,
          payload: { ...original.payload, speechSource: verified ? 'system' : 'uncertain' },
        };
      }
      if (verified) {
        previous = undefined;
        result[index] = {
          ...event,
          payload: { ...details, phase: originalPhase, speechSeq: original.seq },
        };
      }
    }
  }
  return result;
}
