import type { EventEnvelope, GameEvent, VoteRevealedPayload } from '@shared/events';
import type { ReplayEvidence, ReplayVote } from '@shared/replay';
import { halfVotesForVoter, type CountedVote } from '@shared/votes';
import { decisionRefs } from './decisions';
import { hasValidOrder, resolveReplayEvents } from './fallback';

type BallotEvidence = Extract<ReplayEvidence, { kind: 'ballot' }>;
type Cast = Extract<GameEvent, { type: 'VOTE_CAST' }>;
const isSeat = (n: number) => Number.isInteger(n) && n >= 1 && n <= 9;

/** 不从最终警徽推断历史。原票与折算必须逐人、逐目标、逐权重一致。 */
export function verifiedWeights({
  votes,
  countedVotes,
  sheriffSeat,
}: VoteRevealedPayload): CountedVote[] | undefined {
  if (
    sheriffSeat === undefined ||
    (sheriffSeat !== null && !isSeat(sheriffSeat)) ||
    !countedVotes ||
    !votes.length ||
    votes.length !== countedVotes.length ||
    new Set(votes.map((v) => v.seat)).size !== votes.length
  )
    return undefined;
  for (const { seat, target } of votes) {
    const counted = countedVotes.find((v) => v.seat === seat);
    if (
      !counted ||
      counted.target !== target ||
      counted.halfVotes !== halfVotesForVoter(seat, sheriffSeat)
    )
      return undefined;
  }
  return countedVotes;
}

function proofOfBallot(
  payload: VoteRevealedPayload,
  casts: Cast[],
  refs: ReturnType<typeof decisionRefs>,
): BallotEvidence {
  const weights = verifiedWeights(payload);
  const votes: ReplayVote[] = payload.votes.map(({ seat, target }) => {
    const vote: ReplayVote = { seat, target };
    const halfVotes = weights?.find((v) => v.seat === seat)?.halfVotes;
    if (halfVotes !== undefined) vote.halfVotes = halfVotes;
    const own = casts.filter((c) => c.payload.seat === seat);
    const match = own[0];
    if (
      own.length === 1 &&
      match?.payload.target === target &&
      payload.votes.filter((v) => v.seat === seat).length === 1
    ) {
      const thoughtSeq = refs[match.seq];
      if (thoughtSeq !== undefined) vote.thoughtSeq = thoughtSeq;
    }
    return vote;
  });
  const proof: BallotEvidence = { kind: 'ballot', votes };
  if (weights && payload.sheriffSeat !== undefined) proof.sheriffSeat = payload.sheriffSeat;
  return proof;
}

/** 唱票的后继只认相同轮次中直接发生的转场和放逐。代发与存疑不生成本人原话证据。 */
export function replayEvidence(events: readonly EventEnvelope[], playerSeat?: number) {
  const proof: Partial<Record<number, ReplayEvidence>> = {};
  // 损坏的历史不能把不同局或同一序号的证据拼接起来。
  if (!hasValidOrder(events)) return proof;
  const log = resolveReplayEvents(events) as readonly GameEvent[];
  const start = log.find((e) => e.type === 'GAME_STARTED');
  const refs = decisionRefs(log, playerSeat ?? start?.payload.playerSeat);
  let phase: string | undefined;
  let casts: Cast[] = [];
  let pending: { proof: BallotEvidence; seq: number } | undefined;
  let lynchBallot: number | undefined;
  for (const event of log) {
    // 规则拒绝只记一次失败，不能撤回本轮已接受的暗投。
    if (event.type === 'DEGRADED' || event.type === 'AI_THOUGHT' || event.type === 'REJECTED')
      continue;
    const { seq } = event;
    const ballot = pending;
    pending = undefined;
    const ballotSeq = lynchBallot;
    lynchBallot = undefined;
    if (event.type === 'PHASE_CHANGED') {
      const { from, to } = event.payload;
      if (ballot && (!from || from === phase)) {
        if (phase === 'DAY_VOTE' && to === 'DAY_PK_SPEECH') ballot.proof.opensPk = true;
        if (to === 'DAY_LYNCH' && (phase === 'DAY_VOTE' || phase === 'DAY_VOTE_RUNOFF'))
          lynchBallot = ballot.seq;
      }
      phase = to;
    }
    if (
      event.type === 'NIGHT_STARTED' ||
      event.type === 'DAY_STARTED' ||
      event.type === 'SHERIFF_ELECTION_STARTED'
    )
      phase = undefined;
    if (event.type === 'VOTE_CAST' && (phase === 'DAY_VOTE' || phase === 'DAY_VOTE_RUNOFF')) {
      casts.push(event);
      continue;
    }
    if (event.type === 'VOTE_REVEALED') {
      const evidence = proofOfBallot(event.payload, casts, refs);
      proof[seq] = evidence;
      pending = { seq, proof: evidence };
    }
    casts = [];
    if (event.type === 'SPEECH' || event.type === 'LAST_WORDS' || event.type === 'SHERIFF_SPEECH') {
      const { seat, text, speechSource } = event.payload;
      if (speechSource === 'system' || speechSource === 'uncertain') continue;
      if (!isSeat(seat) || typeof text !== 'string' || !text.trim()) continue;
      const thoughtSeq = refs[seq];
      proof[seq] = {
        kind: 'speech',
        seat,
        text,
        ...(thoughtSeq === undefined ? {} : { thoughtSeq }),
      };
    } else if (
      event.type === 'PLAYER_DIED' &&
      event.payload.cause === 'lynch' &&
      isSeat(event.payload.seat)
    ) {
      proof[seq] = {
        kind: 'exile',
        seat: event.payload.seat,
        ...(ballotSeq === undefined ? {} : { ballotSeq }),
      };
    } else if (event.type === 'GAME_ENDED') {
      proof[seq] = { kind: 'end' };
    }
  }
  return proof;
}
