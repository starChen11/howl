import type { SeatId, SheriffBadgeState, SpeechDirection } from '@shared/domain';
import type { ProjectedContext, SheriffElectionStep, SheriffElectionView } from '@shared/project';
import { ROLE_LABELS } from '@shared/terms';

/** RFC-022 新增的竞选子阶段。 */
export function isSheriffElectionPhase(phase: string): boolean {
  return (
    phase === 'DAY_SHERIFF_SIGNUP' ||
    phase === 'DAY_SHERIFF_SPEECH' ||
    phase === 'DAY_SHERIFF_WITHDRAW' ||
    phase === 'DAY_SHERIFF_VOTE' ||
    phase === 'DAY_SHERIFF_PK' ||
    phase === 'DAY_SHERIFF_RUNOFF' ||
    phase === 'DAY_SHERIFF_RESULT'
  );
}

/** 与竞选走同一条「不说话」流程的阶段（定序 / 移交 / 归票不在此列）。 */
export function isSheriffRelatedPhase(phase: string): boolean {
  return (
    isSheriffElectionPhase(phase) ||
    phase === 'DAY_BADGE_TRANSFER' ||
    phase === 'DAY_SHERIFF_ORDER' ||
    phase === 'DAY_SHERIFF_FINAL_SPEECH'
  );
}

/**
 * 首夜竞选期间必须隐藏死亡（RFC-022 §13.1）。
 *
 * 服务端若在 `DAY_ANNOUNCE` 之前就把死亡投影出来，这是泄漏；界面在这里兜住。
 */
export function shouldHideDeaths(ctx: ProjectedContext): boolean {
  return ctx.day === 1 && isSheriffElectionPhase(ctx.phase);
}

/**
 * 把首夜竞选期间的死亡从视图里抹掉。
 *
 * 投影正常时本来就是 9 人全部存活，这个函数不改变任何东西；服务端提前泄漏时它让界面
 * 仍然显示「9 人都在」。**只影响显示**，真实动作仍以服务端为准。
 */
export function maskDeathsDuringElection(ctx: ProjectedContext): ProjectedContext {
  if (!shouldHideDeaths(ctx)) return ctx;

  const allSeats = [...new Set([...ctx.aliveSeats, ...ctx.deadSeats])].sort((a, b) => a - b);
  const publicEvents = ctx.publicEvents.filter(
    (event) =>
      event.type !== 'DAY_STARTED' && event.type !== 'PLAYER_DIED' && event.type !== 'HUNTER_SHOOT',
  );

  return {
    ...ctx,
    aliveSeats: allSeats,
    deadSeats: [],
    publicEvents,
    self: { ...ctx.self, alive: true },
  };
}

/** 公开事件里是否已经出现过竞选。旧对局没有，界面应显示「尚未产生」而不是「无警长」。 */
function hasElectionEvents(ctx: ProjectedContext): boolean {
  return ctx.publicEvents.some(
    (event) =>
      event.type === 'SHERIFF_ELECTION_STARTED' ||
      event.type === 'SHERIFF_ELECTED' ||
      event.type === 'SHERIFF_ELECTION_FAILED' ||
      event.type === 'BADGE_TRANSFERRED' ||
      event.type === 'BADGE_DESTROYED',
  );
}

/** 当前警长；`undefined` 表示事件流里还没有任何警长信息。 */
export function effectiveSheriffSeat(ctx: ProjectedContext): number | null | undefined {
  if (ctx.sheriffSeat !== undefined) return ctx.sheriffSeat;
  if (!hasElectionEvents(ctx)) return undefined;

  let sheriff: number | null = null;
  for (const event of ctx.publicEvents) {
    if (event.type === 'SHERIFF_ELECTED') {
      sheriff = (event.payload as { seat: number }).seat;
    } else if (event.type === 'SHERIFF_ELECTION_FAILED') {
      sheriff = null;
    } else if (event.type === 'BADGE_TRANSFERRED') {
      sheriff = (event.payload as { to: number }).to;
    } else if (event.type === 'BADGE_DESTROYED') {
      sheriff = null;
    }
  }
  return sheriff;
}

/** 警徽状态；`undefined` 表示旧投影没有这个字段。 */
export function effectiveBadge(ctx: ProjectedContext): SheriffBadgeState | undefined {
  if (ctx.badge !== undefined) return ctx.badge;

  let badge: SheriffBadgeState | undefined;
  for (const event of ctx.publicEvents) {
    if (event.type === 'SHERIFF_ELECTION_STARTED') badge = 'none';
    else if (event.type === 'SHERIFF_ELECTED') badge = 'held';
    else if (event.type === 'SHERIFF_ELECTION_FAILED') badge = 'none';
    else if (event.type === 'BADGE_TRANSFERRED') badge = 'held';
    else if (event.type === 'BADGE_DESTROYED') badge = 'destroyed';
  }
  return badge;
}

function electionStepOfPhase(phase: string): SheriffElectionStep {
  switch (phase) {
    case 'DAY_SHERIFF_SIGNUP':
      return 'signup';
    case 'DAY_SHERIFF_SPEECH':
      return 'speech';
    case 'DAY_SHERIFF_WITHDRAW':
      return 'withdraw';
    case 'DAY_SHERIFF_VOTE':
      return 'vote';
    case 'DAY_SHERIFF_PK':
      return 'pk';
    case 'DAY_SHERIFF_RUNOFF':
      return 'runoff';
    case 'DAY_SHERIFF_RESULT':
      return 'result';
    default:
      return null;
  }
}

export function allKnownSeats(ctx: ProjectedContext): number[] {
  return [...new Set([...ctx.aliveSeats, ...ctx.deadSeats])].sort((a, b) => a - b);
}

/** 从公开事件还原竞选公开视图（服务端 `sheriff` 字段缺席时的兜底）。 */
export function electionFromEvents(ctx: ProjectedContext): SheriffElectionView {
  let signups: { seat: number; run: boolean }[] = [];
  let candidates: number[] = [];
  let withdrawn: number[] = [];
  let runoff: number[] = [];
  let candidatesPublished = false;

  for (const event of ctx.publicEvents) {
    switch (event.type) {
      case 'SHERIFF_ELECTION_STARTED':
        signups = [];
        candidates = [];
        withdrawn = [];
        runoff = [];
        candidatesPublished = false;
        break;
      case 'SHERIFF_SIGNUP': {
        const payload = event.payload as { seat: number; run: boolean };
        signups = [...signups, payload];
        break;
      }
      case 'SHERIFF_CANDIDATES': {
        candidates = [...(event.payload as { candidates: number[] }).candidates].sort(
          (a, b) => a - b,
        );
        candidatesPublished = true;
        break;
      }
      case 'SHERIFF_WITHDRAWN': {
        const payload = event.payload as { seat: number; withdraw: boolean };
        if (payload.withdraw) {
          withdrawn = [...new Set([...withdrawn, payload.seat])].sort((a, b) => a - b);
        }
        break;
      }
      case 'SHERIFF_VOTE_REVEALED': {
        const payload = event.payload as { tied?: number[] };
        runoff = payload.tied === undefined ? [] : [...payload.tied].sort((a, b) => a - b);
        break;
      }
      case 'SHERIFF_ELECTION_FAILED':
        runoff = [];
        break;
      default:
        break;
    }
  }

  // 候选人名单还没公布时，用已表态的「上警」列表给界面一个可读的中间态。
  const candidateList =
    candidatesPublished || candidates.length > 0
      ? candidates
      : signups
          .filter((entry) => entry.run)
          .map((entry) => entry.seat)
          .sort((a, b) => a - b);

  const voterList = candidatesPublished
    ? allKnownSeats(ctx).filter((seat) => !candidates.includes(seat))
    : signups
        .filter((entry) => !entry.run)
        .map((entry) => entry.seat)
        .sort((a, b) => a - b);

  return {
    phase: electionStepOfPhase(ctx.phase),
    candidates: candidateList as SeatId[],
    voters: voterList as SeatId[],
    withdrawn: withdrawn as SeatId[],
    signups: [...signups] as { seat: SeatId; run: boolean }[],
    runoff: runoff as SeatId[],
    isCandidate: candidateList.includes(ctx.self.seat),
    isVoter: voterList.includes(ctx.self.seat),
  };
}

/**
 * 当前竞选的公开视图。
 *
 * 服务端投影有 `sheriff` 时原样使用（它是唯一的权威）；没有时退回事件推导，
 * 保证服务端投影接入前界面也能完整跑通。
 */
export function sheriffElectionOf(ctx: ProjectedContext): SheriffElectionView {
  return ctx.sheriff ?? electionFromEvents(ctx);
}

/** 公开事件里自己最后一次退水表态。`undefined` 表示还没表态。 */
export function ownWithdrawalDecision(ctx: ProjectedContext): boolean | undefined {
  let decision: boolean | undefined;
  for (const event of ctx.publicEvents) {
    if (event.type !== 'SHERIFF_WITHDRAWN') continue;
    const payload = event.payload as { seat: number; withdraw: boolean };
    if (payload.seat === ctx.self.seat) decision = payload.withdraw;
  }
  return decision;
}

/** 自己这一轮是否已经投过警长票（`SHERIFF_VOTE_CAST` 只对自己可见）。 */
export function hasCastSheriffVote(ctx: ProjectedContext): boolean {
  // 首轮唱票后会进入 PK/重投；首轮那张票不能把重投的输入也一起藏掉。
  const events = [...ctx.publicEvents, ...ctx.privateEvents].sort((a, b) => a.seq - b.seq);
  let lastReveal = 0;
  for (const event of events) {
    if (event.type === 'SHERIFF_VOTE_REVEALED') lastReveal = event.seq;
  }
  return events.some((event) => {
    if (event.seq <= lastReveal || event.type !== 'SHERIFF_VOTE_CAST') return false;
    return (event.payload as { seat: number }).seat === ctx.self.seat;
  });
}

/** 是否正轮到自己做警长专属决定（用于锁定真相视图，避免挑人时偷看身份）。 */
export function hasPendingSheriffChoice(ctx: ProjectedContext): boolean {
  const sheriff = effectiveSheriffSeat(ctx);
  if (sheriff === undefined || sheriff === null || sheriff !== ctx.self.seat) return false;
  if (ctx.phase === 'DAY_BADGE_TRANSFER') return !ctx.self.alive;
  if (ctx.phase === 'DAY_SHERIFF_ORDER') return ctx.self.alive;
  return false;
}

/** 警长可选的一个发言顺序：起点 + 方向（RFC-022 §3.2）。 */
export interface SheriffOrderOption {
  startSeat: number;
  direction: SpeechDirection;
}

function firstAliveInDirection(
  alive: readonly number[],
  from: number,
  direction: SpeechDirection,
  excludeFrom: boolean,
): number | undefined {
  if (alive.length === 0) return undefined;

  const ordered = direction === 'clockwise' ? [...alive] : [...alive].reverse();
  const index = ordered.indexOf(from);
  const start =
    index !== -1
      ? index + 1
      : direction === 'clockwise'
        ? ordered.findIndex((seat) => seat > from)
        : ordered.findIndex((seat) => seat < from);
  const begin = start === -1 ? 0 : start;

  for (let offset = 0; offset < ordered.length; offset += 1) {
    const seat = ordered[(begin + offset) % ordered.length];
    if (seat === undefined) continue;
    if (excludeFrom && seat === from) continue;
    return seat;
  }

  return excludeFrom && alive.includes(from) ? from : undefined;
}

/**
 * 警长今天可选的发言起点与方向。
 *
 * 与引擎同一套规则：恰好 1 人死亡用死者做基准，否则用警长；方向写进动作，不靠位置猜。
 */
export function sheriffOrderOptions(ctx: ProjectedContext): SheriffOrderOption[] {
  // 服务端投影已给出权威选项（起点 + 方向）时直接采用，避免客户端重启一套规则。
  if (ctx.sheriffOrderOptions !== undefined) {
    return ctx.sheriffOrderOptions.map((option) => ({
      startSeat: option.startSeat,
      direction: option.direction,
    }));
  }

  const sheriff = effectiveSheriffSeat(ctx);
  if (typeof sheriff !== 'number') return [];

  const started = [...ctx.publicEvents].reverse().find((event) => event.type === 'DAY_STARTED');
  const deaths = (
    (started?.payload as { diedLastNight?: number[] } | undefined)?.diedLastNight ?? []
  )
    .slice()
    .sort((a, b) => a - b);
  const base = deaths.length === 1 ? deaths[0] : sheriff;
  if (base === undefined) return [];

  const alive = [...ctx.aliveSeats].sort((a, b) => a - b);
  return (['clockwise', 'counterclockwise'] as const)
    .map((direction) => ({
      direction,
      startSeat: firstAliveInDirection(alive, base, direction, base === sheriff),
    }))
    .filter((option): option is SheriffOrderOption => option.startSeat !== undefined);
}

export function directionLabel(direction: SpeechDirection): string {
  return direction === 'clockwise' ? '顺时针' : '逆时针';
}

/** 竞选失败原因的中文名（RFC-022 §2.2）。 */
export function sheriffFailureReasonLabel(reason: string): string {
  switch (reason) {
    case 'no-candidates':
      return '无人上警';
    case 'all-withdrawn':
      return '全部退水';
    case 'no-voters':
      return '没有警下投票人';
    case 'no-valid-votes':
      return '没有有效票';
    case 'double-tie':
      return '重投再次平票';
    case 'self-exposed':
      return `${ROLE_LABELS.wolf}自曝中止竞选`;
    default:
      return reason;
  }
}
