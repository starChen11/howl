import type { SeatId } from '@shared/domain';
import type { SheriffElectionView } from '@shared/project';
import type { GameViewResponse, SubmitResult } from './api';
import { isSeat, projectedReceipt, type BallotKind, type BallotReceipt } from './ballot-receipt';
import { electionFromEvents } from './sheriff-state';

export function sheriffTargets(election: SheriffElectionView, self: number, runoff: boolean) {
  const candidates = runoff ? election.runoff : election.candidates;
  return [...new Set(candidates)]
    .filter((seat) => isSeat(seat) && seat !== self && !election.withdrawn.includes(seat))
    .sort((a, b) => a - b);
}

export interface Ballot {
  key: string;
  type: BallotKind;
  runoff: boolean;
  targets: SeatId[];
  allowAbstain: boolean;
  stage: 'inactive' | 'ready' | 'sending' | 'checking' | 'received';
  receipt: BallotReceipt | undefined;
}

function roundKey(gameId: string, { day, phase, self }: GameViewResponse['view']) {
  return [gameId, day, phase, self.seat].join('/');
}

function projectedBallot(gameId: string, { view: ctx, version }: GameViewResponse): Ballot | null {
  const { phase, self } = ctx;
  const sheriff = phase === 'DAY_SHERIFF_VOTE' || phase === 'DAY_SHERIFF_RUNOFF';
  if (!sheriff && phase !== 'DAY_VOTE' && phase !== 'DAY_VOTE_RUNOFF') return null;

  const type = sheriff ? 'SHERIFF_VOTE' : 'VOTE';
  const runoff = phase.endsWith('_RUNOFF');
  const key = roundKey(gameId, ctx);
  const receipt = projectedReceipt(ctx, type, gameId, version);
  let targets: SeatId[] = [];
  if (sheriff) {
    const election =
      ctx.sheriff ??
      electionFromEvents({
        ...ctx,
        publicEvents: ctx.publicEvents
          .filter((e) => e.visibleTo === 'public' && e.gameId === gameId && e.seq <= version)
          .sort((a, b) => a.seq - b.seq),
      });
    if (election.isVoter && election.phase === (runoff ? 'runoff' : 'vote')) {
      targets = sheriffTargets(election, self.seat, runoff);
    }
  } else {
    targets = [...new Set(ctx.legalTargets)].filter(
      (seat): seat is SeatId => isSeat(seat) && seat !== self.seat && ctx.aliveSeats.includes(seat),
    );
  }
  const allowAbstain =
    !runoff && (sheriff ? targets.length > 0 : ctx.legalTargets.includes('abstain'));
  return {
    key,
    type,
    runoff,
    targets,
    allowAbstain,
    receipt,
    stage: !self.alive
      ? 'inactive'
      : receipt
        ? 'received'
        : targets.length > 0 || allowAbstain
          ? 'ready'
          : 'inactive',
  };
}

/**
 * 每张牌桌一个读取序列。先按请求起点挡住提交前的读，再按服务端版本防止倒退。
 * 当前正在发出的票有独立标识。换日、重投或收到本人的票，旧请求都只能触发刷新。
 */
export class TableReads {
  constructor(private readonly gameId: string) {}
  private issued = 0;
  private cutoff = 0;
  private floor = 0;
  private latest: GameViewResponse | null = null;
  private pending: Ballot | null = null;
  ballot: Ballot | null = null;
  released = false;

  begin() {
    return ++this.issued;
  }

  stale(id: number) {
    return this.released || id <= this.cutoff;
  }

  receive(id: number, response: GameViewResponse) {
    const { view, version } = response;
    if (this.stale(id) || !Number.isSafeInteger(version) || version < this.floor) return false;
    if (
      !isSeat(view?.self?.seat) ||
      (this.latest && this.latest.view.self.seat !== view.self.seat) ||
      ('gameId' in response && response.gameId !== this.gameId) ||
      !Array.isArray(view.publicEvents) ||
      !Array.isArray(view.privateEvents) ||
      view.publicEvents.some((e) => e.gameId !== this.gameId) ||
      view.privateEvents.some((e) => e.gameId !== this.gameId)
    )
      return false;
    // 游戏接口沿用可见事件上的局号。两边同时缺失时，不能用一张空表解锁发送中的票。
    const previous = this.ballot;
    if (
      previous &&
      previous.stage !== 'ready' &&
      previous.stage !== 'inactive' &&
      !('gameId' in response) &&
      !view.publicEvents.length &&
      !view.privateEvents.length
    )
      return false;
    const next = projectedBallot(this.gameId, response);
    this.cutoff = id;
    this.floor = version;
    this.latest = response;
    if (!next || previous?.key !== next.key || !view.self.alive || next.receipt) {
      this.pending = null;
      this.ballot = next;
    } else if (previous.stage === 'received') {
      // 明确回执不能被随后缺少票据的同轮视图撤销。
      this.ballot = previous;
    } else if (this.pending) {
      this.ballot = { ...next, stage: 'sending' };
    } else if (previous.stage === 'checking' && next.stage !== 'ready') {
      this.ballot = { ...next, stage: 'checking' };
    } else this.ballot = next;
    return true;
  }

  send(type: BallotKind, target: unknown, view: GameViewResponse) {
    // 轮询可能先于下一次渲染返回。同版本同轮的确认仍有效，资格、目标与截止时间以最新读数为准。
    const ballot = this.ballot;
    if (
      this.released ||
      !this.latest ||
      this.latest.version !== view.version ||
      this.latest.timer?.remainingSeconds === 0 ||
      !ballot ||
      ballot.key !== roundKey(this.gameId, view.view) ||
      ballot.type !== type ||
      ballot.stage !== 'ready' ||
      view.timer?.remainingSeconds === 0
    )
      return;
    if (
      target === 'abstain'
        ? !ballot.allowAbstain
        : !isSeat(target) || !ballot.targets.includes(target)
    )
      return;
    this.pending = ballot;
    this.ballot = { ...ballot, stage: 'sending' };
    return ballot;
  }

  /** 写请求结束后，只用此后发起、不低于已知版本的读来核对。 */
  afterWrite(version?: number) {
    this.cutoff = this.issued;
    if (version !== undefined && Number.isSafeInteger(version))
      this.floor = Math.max(this.floor, version);
  }

  finish(sent: Ballot, result: SubmitResult) {
    if (this.released || this.pending !== sent) return false;
    this.pending = null;
    this.afterWrite(result.version);
    const receipt = result.ok ? result.receipt : undefined;
    this.ballot = { ...sent, stage: receipt ? 'received' : 'checking', receipt };
    return true;
  }
}
