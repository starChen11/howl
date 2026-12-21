import { SEAT_IDS, type SeatId } from '@shared/domain';
import { dayLabel, phaseLabel } from '@shared/phase-labels';
import type { ReplayEvidence, ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';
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
export function isSpeech(entry: TimelineEntry): entry is SpeechEntry {
  return entry.evidence?.kind === 'speech' && entry.evidence.text.trim().length > 0;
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

/** 引用必须双向唯一，不能借用隔壁同席的记录。 */
export function sourceFor(
  thought: ThoughtEntry,
  timeline: readonly TimelineEntry[],
): TimelineEntry | undefined {
  if (!thought.reason.trim() || thought.kind === 'night-action') return undefined;
  const matches = timeline.filter((entry) =>
    isSpeech(entry)
      ? entry.evidence.thoughtSeq === thought.seq
      : isBallot(entry) && entry.evidence.votes.some((v) => v.thoughtSeq === thought.seq),
  );
  const source = matches[0];
  if (matches.length !== 1 || !source || timeline.some((entry) => entry.seq === thought.seq))
    return undefined;
  if (isSpeech(source)) {
    if (
      thought.kind !== 'speech' ||
      source.evidence.seat !== thought.seat ||
      thought.seq <= source.seq
    )
      return undefined;
    if (
      timeline.some(
        (e) => e.seq > source.seq && e.seq < thought.seq && (isSpeech(e) || isBallot(e)),
      )
    )
      return undefined;
    return source;
  }
  if (thought.kind !== 'vote' || !isBallot(source)) return undefined;
  const refs = source.evidence.votes.filter((v) => v.thoughtSeq === thought.seq);
  const vote = refs[0];
  if (
    refs.length !== 1 ||
    !vote ||
    vote.seat !== thought.seat ||
    source.evidence.votes.filter((v) => v.seat === vote.seat).length !== 1
  )
    return undefined;
  if (thought.chose !== (vote.target === 'abstain' ? '弃权' : '投 ' + vote.target + ' 号'))
    return undefined;
  const lo = Math.min(thought.seq, source.seq),
    hi = Math.max(thought.seq, source.seq);
  if (timeline.some((e) => e.seq > lo && e.seq < hi && (isBallot(e) || isSpeech(e))))
    return undefined;
  return source;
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
  return sourceFor(t, timeline)?.seq === source.seq ? t : null;
}

export function recordedThought(s: ReplaySnapshot, source: TimelineEntry, seq: number | undefined) {
  const thought = matchingThought(source, seq, s.thoughts, s.timeline);
  if (!thought || thought.seat === s.playerSeat || s.degraded.includes(thought.seq)) return null;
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

function beforeVote(ballot: BallotEntry, timeline: TimelineEntry[]) {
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
    if (isSpeech(e) && phases.includes(e.phase)) entries.push(e);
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
  const recent = linked ? beforeVote(linked, timeline) : [];
  const paired = (e: SpeechEntry) => recordedThought(snapshot, e, e.evidence.thoughtSeq) !== null;
  const local = initial ? recent.find(paired) : undefined;
  const other =
    initial && !local
      ? timeline.find((e): e is SpeechEntry => isSpeech(e) && paired(e))
      : undefined;
  const speech = selected && isSpeech(selected) ? selected : (local ?? other);
  const ballot =
    initial && !speech
      ? (linked ?? timeline.find(isBallot))
      : selected && isBallot(selected)
        ? selected
        : undefined;
  const thought = speech ? recordedThought(snapshot, speech, speech.evidence.thoughtSeq) : null;
  return { linked, previous: recent[0], speech, other, ballot, thought };
}
