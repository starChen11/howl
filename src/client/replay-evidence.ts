import { SEAT_IDS, type Phase, type SeatId } from '@shared/domain';
import { dayLabel, phaseLabel } from '@shared/phase-labels';
import {
  SPEECH_EXITS,
  type ReplayEvidence,
  type ReplaySnapshot,
  type ThoughtEntry,
  type TimelineEntry,
} from '@shared/replay';
import {
  formatHalfVotes,
  halfVotesForVoter,
  tallyCountedVotes,
  type CountedVote,
} from '@shared/votes';
import type { VoteBarItem } from './replay-helpers';

type Ballot = Extract<ReplayEvidence, { kind: 'ballot' }>;
export type BallotEntry = TimelineEntry & { evidence: Ballot };
export type SpeechEntry = TimelineEntry & { evidence: Extract<ReplayEvidence, { kind: 'speech' }> };

export function isBallot(entry: TimelineEntry): entry is BallotEntry {
  return entry.evidence?.kind === 'ballot';
}
/** 旧快照中的 speech 只是正文，不能单独证明作者。显示标签和引用采用同一判定。 */
export function speechStatus(entry: TimelineEntry, snapshot?: ReplaySnapshot) {
  const { evidence, speechSource, seq } = entry;
  if (speechSource === 'system' || speechSource === 'uncertain') return speechSource;
  if (evidence?.kind !== 'speech') return undefined;
  if (
    speechSource !== 'speaker' ||
    entry.degradedSeq !== undefined ||
    entry.degradation ||
    !Object.hasOwn(SPEECH_EXITS, entry.phase) ||
    !validSeat(evidence.seat) ||
    !evidence.text.trim() ||
    snapshot?.degraded.includes(seq) ||
    snapshot?.timeline.some(
      (e) => e.degradation?.speechSeq === seq || (e !== entry && e.seq === seq),
    )
  )
    return 'uncertain';
  return 'speaker';
}

export function isSpeech(entry: TimelineEntry, snapshot?: ReplaySnapshot): entry is SpeechEntry {
  return speechStatus(entry, snapshot) === 'speaker';
}
export function entryLabel(entry: TimelineEntry) {
  const name = phaseLabel(entry.phase);
  const date = entry.day === 0 ? '开局' : dayLabel(entry.day, entry.phase);
  return name === date || name === entry.phase ? date : date + ' · ' + name;
}

function validSeat(value: number): value is SeatId {
  return SEAT_IDS.some((id) => id === value);
}

export function tallyOf(ballot: Ballot): VoteBarItem[] | null {
  const { sheriffSeat, votes } = ballot;
  if (
    sheriffSeat === undefined ||
    (sheriffSeat !== null && !validSeat(sheriffSeat)) ||
    !votes.length ||
    new Set(votes.map((v) => v.seat)).size !== votes.length
  )
    return null;
  const counted: CountedVote[] = [];
  for (const { seat, target, halfVotes } of votes) {
    if (!validSeat(seat) || (target !== 'abstain' && !validSeat(target))) return null;
    if (halfVotes !== halfVotesForVoter(seat, sheriffSeat)) return null;
    counted.push({ seat, target, halfVotes });
  }
  return tallyCountedVotes(counted).map((row) => ({
    target: row.target,
    weightText: formatHalfVotes(row.halfVotes),
    weightValue: Number(formatHalfVotes(row.halfVotes)),
    rawVotes: row.votes,
  }));
}

/** 旧快照可能只有部分时间线。只用已记录的日次、阶段和证据排除不可能的引用。 */
function sameSpeechDecision(source: SpeechEntry, between: TimelineEntry[]) {
  const exits: readonly string[] | undefined = Object.hasOwn(SPEECH_EXITS, source.phase)
    ? SPEECH_EXITS[source.phase as Phase]
    : undefined;
  if (!exits) return false;
  if (!between.length) return true;
  const next = between[0];
  if (between.length !== 1 || !next || next.evidence || !exits.includes(next.phase)) return false;
  return next.day === source.day + (next.phase === 'NIGHT_WOLF_CHAT' ? 1 : 0);
}

function sameVoteDecision(source: BallotEntry, seq: number, timeline: readonly TimelineEntry[]) {
  if (source.phase !== 'DAY_VOTE' && source.phase !== 'DAY_VOTE_RUNOFF') return false;
  const before = seq < source.seq;
  const between = timeline.filter(
    (e) => e.seq > Math.min(seq, source.seq) && e.seq < Math.max(seq, source.seq),
  );
  if (before) {
    const prior = timeline.filter((e) => e.seq < seq).at(-1);
    if (prior && (prior.day !== source.day || isBallot(prior) || prior.phase !== source.phase))
      return false;
    return between.every((e) => e.day === source.day && e.phase === source.phase && !e.evidence);
  }
  // 最后一票的审计在唱票、放逐甚至入夜转场之后，不能把它归给下一轮。
  if (!between.length) return true;
  const first = between[0];
  if (!first || first.evidence) return false;
  if (first.phase === 'NIGHT_WOLF_CHAT')
    return first.day === source.day + 1 && between.length === 1;
  if (first.phase === 'DAY_PK_SPEECH')
    return source.phase === 'DAY_VOTE' && first.day === source.day && between.length === 1;
  if (first.phase !== 'DAY_LYNCH') return false;
  return between.every(
    (e) =>
      e.day === source.day &&
      ['DAY_LYNCH', 'DAY_LAST_WORDS', 'FINISHED'].includes(e.phase) &&
      (!e.evidence || e.evidence.kind === 'exile' || e.evidence.kind === 'end'),
  );
}

/** 引用必须双向唯一，不能借用隔壁同席的记录。 */
export function sourceFor(
  thought: ThoughtEntry,
  timeline: readonly TimelineEntry[],
): TimelineEntry | undefined {
  if (!thought.reason.trim() || thought.kind === 'night-action') return undefined;
  const matches = timeline.filter((entry) =>
    entry.evidence?.kind === 'speech'
      ? entry.evidence.thoughtSeq === thought.seq
      : isBallot(entry) && entry.evidence.votes.some((v) => v.thoughtSeq === thought.seq),
  );
  const source = matches[0];
  if (matches.length !== 1 || !source || timeline.some((entry) => entry.seq === thought.seq))
    return undefined;
  if (isSpeech(source)) {
    if (
      timeline.some((row) => row.degradation?.speechSeq === source.seq) ||
      thought.kind !== 'speech' ||
      source.evidence.seat !== thought.seat ||
      thought.seq <= source.seq
    )
      return undefined;
    const between = timeline.filter((e) => e.seq > source.seq && e.seq < thought.seq);
    return sameSpeechDecision(source, between) ? source : undefined;
  }
  if (thought.kind !== 'vote' || !isBallot(source) || source.speechSource !== undefined)
    return undefined;
  const refs = source.evidence.votes.filter((v) => v.thoughtSeq === thought.seq);
  const vote = refs[0];
  if (
    refs.length !== 1 ||
    !vote ||
    vote.seat !== thought.seat ||
    timeline.some(
      (row) =>
        row.degradation?.action === 'vote' &&
        row.degradation.seat === vote.seat &&
        row.day === source.day &&
        (row.degradation.phase ?? row.phase) === source.phase,
    ) ||
    source.evidence.votes.filter((v) => v.seat === vote.seat).length !== 1
  )
    return undefined;
  if (thought.chose !== (vote.target === 'abstain' ? '弃权' : '投 ' + vote.target + ' 号'))
    return undefined;
  return sameVoteDecision(source, thought.seq, timeline) ? source : undefined;
}

export function matchingThought(
  source: TimelineEntry,
  seq: number | undefined,
  thoughts: readonly ThoughtEntry[],
  timeline: readonly TimelineEntry[],
): ThoughtEntry | null {
  if (seq === undefined) return null;
  const matches = thoughts.filter((t) => t.seq === seq);
  const t = matches[0];
  if (matches.length !== 1 || !t) return null;
  if (thoughts.some((other) => other.seq > source.seq && other.seq < t.seq)) return null;
  return sourceFor(t, timeline) === source ? t : null;
}

export function recordedThought(s: ReplaySnapshot, source: TimelineEntry, seq: number | undefined) {
  const thought = matchingThought(source, seq, s.thoughts, s.timeline);
  if (!thought || thought.seat === s.playerSeat) return null;
  if (source.evidence?.kind === 'speech' && !isSpeech(source, s)) return null;
  // 降级和推理分别落盘。唱票以前可能还有别人的降级，不能把它算到每位投票人头上。
  if (
    s.degraded.some(
      (n) => n === thought.seq || n === thought.seq - 1 || (n > source.seq && n < thought.seq),
    )
  )
    return null;
  return thought;
}

export function keyMoments(timeline: readonly TimelineEntry[]) {
  const exile = timeline.find((e) => e.evidence?.kind === 'exile');
  const pk = timeline.find((e) => isBallot(e) && e.phase === 'DAY_VOTE' && e.evidence.opensPk);
  const end = timeline.find((e) => e.evidence?.kind === 'end');
  const items = [
    { entry: exile, label: '首次放逐' },
    { entry: pk, label: '平票再发言' },
    { entry: end, label: '终局' },
  ]
    .flatMap(({ entry, label }) => (entry ? [{ entry, label }] : []))
    .sort((a, b) => a.entry.seq - b.entry.seq);
  return { items, preferred: exile ?? pk ?? end ?? timeline.at(-1) };
}

function ballotFor(entry: TimelineEntry | undefined, timeline: TimelineEntry[]) {
  if (!entry) return undefined;
  if (isBallot(entry)) return entry;
  if (entry.evidence?.kind !== 'exile' || !entry.evidence.ballotSeq) return undefined;
  const { ballotSeq } = entry.evidence;
  const index = timeline.findIndex((e) => e.seq === ballotSeq);
  const ballot = timeline[index];
  if (
    !ballot ||
    !isBallot(ballot) ||
    ballot.day !== entry.day ||
    ballot.seq >= entry.seq ||
    ballot.evidence.opensPk ||
    !['DAY_VOTE', 'DAY_VOTE_RUNOFF'].includes(ballot.phase)
  )
    return undefined;
  const between = timeline.slice(index + 1, timeline.indexOf(entry));
  if (
    !between.length ||
    !between.some((x) => x.phase === 'DAY_LYNCH') ||
    between.some(
      (x) => x.evidence || x.day !== entry.day || ![ballot.phase, 'DAY_LYNCH'].includes(x.phase),
    )
  )
    return undefined;
  return ballot;
}

function beforeVote(ballot: BallotEntry, snapshot: ReplaySnapshot) {
  const { timeline } = snapshot;
  const phases =
    ballot.phase === 'DAY_VOTE_RUNOFF'
      ? ['DAY_PK_SPEECH']
      : ballot.phase === 'DAY_VOTE'
        ? ['DAY_SPEECH', 'DAY_SHERIFF_FINAL_SPEECH']
        : [];
  const entries: SpeechEntry[] = [];
  for (let i = timeline.indexOf(ballot) - 1; i >= 0; i--) {
    const e = timeline[i];
    if (
      !e ||
      e.day !== ballot.day ||
      isBallot(e) ||
      e.evidence?.kind === 'exile' ||
      e.evidence?.kind === 'end'
    )
      break;
    if (e.phase !== ballot.phase && !phases.includes(e.phase)) break;
    if (isSpeech(e, snapshot) && phases.includes(e.phase)) entries.push(e);
  }
  return entries;
}

/** 首屏示例独立于选中记录。发生主动选择后不再补另一条动机或唱票。 */
export function focusOf(
  snapshot: ReplaySnapshot,
  selected: TimelineEntry | undefined,
  initial: boolean,
) {
  const timeline = snapshot.timeline;
  const linked = ballotFor(selected, timeline);
  const recent = linked ? beforeVote(linked, snapshot) : [];
  const paired = (e: SpeechEntry) => recordedThought(snapshot, e, e.evidence.thoughtSeq) !== null;
  const local = initial ? recent.find(paired) : undefined;
  // 末条记录也可能是发言。首屏示例先按配对规则查找，只有主动选择才直接读该条。
  const speech = initial
    ? (local ?? timeline.find((e): e is SpeechEntry => isSpeech(e) && paired(e)))
    : selected && isSpeech(selected, snapshot)
      ? selected
      : undefined;
  const other = initial && !local && speech !== undefined && speech !== selected;
  const ballot =
    initial && !speech
      ? (linked ?? timeline.find(isBallot))
      : selected && isBallot(selected)
        ? selected
        : undefined;
  const thought = speech ? recordedThought(snapshot, speech, speech.evidence.thoughtSeq) : null;
  return { linked, previous: recent[0], speech, other, ballot, thought };
}
