import type { SeatId } from '@shared/domain';
import type { GameViewResponse } from './api';
import { currentNightWolfEvents, currentWolfVotes } from './app-helpers';
import { isSeat } from './ballot-receipt';

/** 狼聊、首投和重投沿用独立时限。确认过的狼仍能看到队友本轮的票。 */
function projectedTurn({ view, version, timer }: GameViewResponse) {
  const { self, phase, pending, wolfVoteOpen, knowledge, aliveSeats } = view;
  if (!self.alive || self.role !== 'wolf' || !phase.startsWith('NIGHT')) return null;
  if (pending !== 'chat' && !wolfVoteOpen) return null;

  let nightStart = 0;
  for (const event of view.publicEvents) {
    if (event.seq > version || event.seq <= nightStart) continue;
    if (event.type === 'NIGHT_STARTED' || event.type === 'DAY_STARTED') nightStart = event.seq;
  }
  const events = view.privateEvents
    .filter((e) => e.visibleTo === 'wolves' && e.seq > nightStart && e.seq <= version)
    .sort((a, b) => a.seq - b.seq);
  const { votes, boundary, tied } = currentWolfVotes(events);
  const action =
    pending === 'chat' ? 'chat' : pending === 'wolf-runoff' || tied ? 'wolf-runoff' : 'wolf-vote';
  const targets = (view.wolfCandidates ?? view.legalTargets).filter(
    (seat): seat is SeatId =>
      isSeat(seat) &&
      seat !== self.seat &&
      aliveSeats.includes(seat) &&
      !knowledge.teammates.includes(seat) &&
      (!tied || tied.includes(seat)),
  );
  const readySeats = currentNightWolfEvents(events)
    .filter((e) => e.type === 'WOLF_READY_MARKED')
    .map((e) => (e.payload as { seat: number }).seat);
  return {
    key: [view.day, self.seat, action, boundary].join('/'),
    pending: action,
    version,
    expired: timer?.remainingSeconds === 0,
    targets,
    votes,
    own: votes.find((vote) => vote.seat === self.seat),
    readySeats,
    selfReady: readySeats.includes(self.seat),
  } as const;
}

export type WolfTurn = NonNullable<ReturnType<typeof projectedTurn>> & {
  stage: 'ready' | 'sending' | 'checking';
};

/** 与会话的读取顺序配合。只用已读到的本轮意向，按下确认时再核对一次。 */
export class WolfTurns {
  turn: WolfTurn | null = null;
  private sending: WolfTurn | null = null;

  receive(response: GameViewResponse) {
    const previous = this.turn;
    const next = projectedTurn(response);
    if (!next || previous?.key !== next.key || next.own?.confirmed) this.sending = null;
    this.turn = next ? { ...next, stage: this.sending ? 'sending' : 'ready' } : null;
    if (this.turn && previous?.key === this.turn.key) {
      // 同一轮的后续读取即使缺少票据，也不能撤销已经确认的票。
      if (previous.own?.confirmed && !this.turn.own?.confirmed) {
        const other = this.turn.votes.filter((v) => v.seat !== previous.own?.seat);
        this.turn = { ...this.turn, own: previous.own, votes: [previous.own, ...other] };
      }
      if (previous.expired) this.turn = { ...this.turn, expired: true };
    }
    return this.turn;
  }

  send({ type, target, confirmed }: Record<string, unknown>, shown: WolfTurn | null) {
    const turn = this.turn;
    if (
      !turn ||
      turn.expired ||
      turn.stage !== 'ready' ||
      shown?.key !== turn.key ||
      shown.version !== turn.version
    )
      return;
    if (type === 'WOLF_VOTE') {
      if (
        turn.pending === 'chat' ||
        turn.own?.confirmed ||
        !isSeat(target) ||
        !turn.targets.includes(target) ||
        (confirmed && target !== turn.own?.target)
      )
        return;
    } else if (turn.pending !== 'chat' || (type === 'WOLF_READY' && turn.selfReady)) return;
    this.sending = turn;
    this.turn = { ...turn, stage: 'sending' };
    return turn;
  }

  finish(sent: WolfTurn) {
    if (sent !== this.sending || !this.turn) return false;
    this.sending = null;
    this.turn = { ...this.turn, stage: 'checking' };
    return true;
  }
}
