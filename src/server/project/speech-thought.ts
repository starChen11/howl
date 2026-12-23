import type { Phase, SeatId } from '@shared/domain';
import type { EventEnvelope, GameEventMap, SpeechPayload } from '@shared/events';
import { isSpeechEvent } from '@shared/events';
import { SPEECH_EXITS } from '@shared/replay';

type Thought = GameEventMap['AI_THOUGHT'];
type Source = NonNullable<SpeechPayload['speechSource']>;
type Statement = { seq: number; phase: Phase | undefined; source: Source };

function evidence(
  { decisionSeq, decisionAction, phase }: Thought,
  versions: Partial<Record<number, Statement>>,
): Source | undefined {
  if (decisionAction !== undefined && decisionAction !== 'SPEECH') return undefined;
  if (phase !== undefined && SPEECH_EXITS[phase] === undefined) return undefined;

  // 编排层写的是提交后版本（可能是转场），旧 toThought 写的是提交前版本。
  // 只有后一条正好是本人发言时，才把它作为旧格式候选，不能跨过别的动作。
  const submitted = versions[decisionSeq];
  const next = versions[decisionSeq + 1];
  const before = next?.seq === decisionSeq + 1 ? next : undefined;
  const candidates = [submitted, before].filter(
    (entry): entry is Statement =>
      entry !== undefined && (phase === undefined || entry.phase === phase),
  );
  if (candidates.length === 1) return candidates[0]?.source;
  if (decisionAction === 'SPEECH' || phase !== undefined || submitted || before) return 'uncertain';
  return undefined;
}

/**
 * 按发生时的授权先筛历史，再在 excludeSeq 之前给本席判断标注发言来源。
 * 只看已经可见的同席记录，不向模型或客户端填补任何隐藏阶段。
 */
export function annotateSpeechThoughts(
  visible: EventEnvelope[],
  observer: SeatId,
): EventEnvelope[] {
  const versions: Partial<Record<number, Statement>> = {};
  let phase: Phase | undefined;
  return visible.map((event) => {
    if (event.type === 'PHASE_CHANGED') {
      const { from, to } = event.payload as GameEventMap['PHASE_CHANGED'];
      const speech = versions[event.seq - 1];
      if (speech && speech.phase === from && SPEECH_EXITS[from]?.includes(to)) {
        versions[event.seq] = speech;
      }
      phase = to;
    } else if (event.type === 'NIGHT_STARTED') {
      const speech = versions[event.seq - 1];
      if (speech?.phase === 'DAY_LAST_WORDS') versions[event.seq] = speech;
      phase = undefined;
    } else if (isSpeechEvent(event) && event.visibleTo === 'public') {
      const { seat, speechSource } = event.payload as SpeechPayload;
      if (seat === observer) {
        versions[event.seq] = { seq: event.seq, phase, source: speechSource ?? 'speaker' };
      }
    } else if (
      event.type === 'SHERIFF_WITHDRAWN' ||
      event.type === 'VOTE_CAST' ||
      event.type === 'SHERIFF_VOTE_CAST' ||
      event.type === 'SPEECH_SKIPPED'
    ) {
      // 本席紧接着退水、投票或过麦，上一轮的转场版本也是这次动作的提交前版本。
      // 旧格式判断不能再仅凭该版本归给上轮发言，直接指向原发言的证据不受影响。
      const preceding = versions[event.seq - 1];
      if (
        preceding &&
        preceding.seq !== event.seq - 1 &&
        (event.payload as { seat: SeatId }).seat === observer
      ) {
        delete versions[event.seq - 1];
      }
    } else if (event.type === 'AI_THOUGHT') {
      const { speechSource: stored, ...thought } = event.payload as Thought;
      const source =
        event.visibleTo === `self:${observer}` && thought.seat === observer
          ? evidence(thought, versions)
          : undefined;
      // 判断本身不能声明它所依赖的台词是自主原话。
      if (source !== stored) {
        return { ...event, payload: source ? { ...thought, speechSource: source } : thought };
      }
    }
    return event;
  });
}
