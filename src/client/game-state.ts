import type { SpeechDirection } from '@shared/domain';
import type { LastWordsView, ProjectedContext } from '@shared/project';
import { dayLabel, phaseLabel } from '@shared/phase-labels';
import {
  allKnownSeats,
  effectiveSheriffSeat,
  maskDeathsDuringElection,
  sheriffElectionOf,
} from './sheriff-state';

export {
  isSheriffElectionPhase,
  isSheriffRelatedPhase,
  shouldHideDeaths,
  maskDeathsDuringElection,
  effectiveSheriffSeat,
  effectiveBadge,
  electionFromEvents,
  sheriffElectionOf,
  ownWithdrawalDecision,
  hasCastSheriffVote,
  hasPendingSheriffChoice,
  type SheriffOrderOption,
  sheriffOrderOptions,
  directionLabel,
  sheriffFailureReasonLabel,
} from './sheriff-state';

/**
 * 从投影推导界面要显示的东西（RFC-012 §2.3 / RFC-022 §7）。
 *
 * **不另外算一份状态**：当前发言者、已发言、已出局全部来自投影与公开事件，
 * 前端只是把它们排成可读的形状。
 *
 * RFC-022 的警长信息在服务端投影接入前可能缺席。这里的 `effective*` 系列会退回公开
 * 事件（`SHERIFF_ELECTED` / `SHERIFF_ORDER_CHOSEN` …）推导，投影一就绪就自动优先用它。
 */

export interface SeatView {
  seat: number;
  alive: boolean;
  isSelf: boolean;
  hasSpoken: boolean;
  speaking: boolean;
  /** 当前警长（警徽仍在他手里）。 */
  sheriff?: boolean;
  /** 正在竞选，且该席位在警上。 */
  candidate?: boolean;
  /** 正在竞选，且该席位有警长投票权（警下）。 */
  voter?: boolean;
  /** 已退水。 */
  withdrawn?: boolean;
}

export interface BoardView {
  seats: SeatView[];
  speakingSeat: number | null;
  aliveCount: number;
  day: number;
  phase: string;
}

/**
 * 自己这一轮已经提交的放逐票（`VOTE_CAST` 只对自己可见）。
 *
 * 自曝取消放逐时没有唱票。新一天和同日重投都要重新划定票箱的起点。
 */
export function ownDayVote(
  ctx: ProjectedContext,
): { seat: number; target: number | 'abstain' } | undefined {
  let roundStart = 0;
  for (const event of ctx.publicEvents) {
    if (event.type === 'DAY_STARTED' || event.type === 'VOTE_REVEALED') {
      roundStart = Math.max(roundStart, event.seq);
    }
  }
  for (const event of ctx.privateEvents) {
    if (event.seq <= roundStart || event.type !== 'VOTE_CAST') continue;
    const vote = event.payload as { seat: number; target: number | 'abstain' };
    if (vote.seat === ctx.self.seat) return vote;
  }
  return undefined;
}

/**
 * 遗言阶段的公开进度（RFC-024）。
 *
 * 服务端投影给出权威的 `lastWords`；旧投影 / 客户端实测夹具没有该字段时，退回公开事件推导，
 * 保证 `DAY_LAST_WORDS` 的输入框与席位标记不会因为缺字段而消失。
 */
export function lastWordsViewOf(ctx: ProjectedContext): LastWordsView | null {
  if (ctx.phase !== 'DAY_LAST_WORDS') return null;
  if (ctx.lastWords !== undefined) return ctx.lastWords;

  let seats: number[] = [];
  let mode: LastWordsView['mode'] = 'first-night';
  let startIndex = -1;
  ctx.publicEvents.forEach((event, index) => {
    if (event.type !== 'LAST_WORDS_STARTED') return;
    const payload = event.payload as {
      seats?: number[];
      mode?: LastWordsView['mode'];
    };
    seats = [...(payload.seats ?? [])].sort((a, b) => a - b);
    mode = payload.mode ?? 'first-night';
    startIndex = index;
  });
  if (startIndex === -1) return null;

  const spoken = ctx.publicEvents
    .slice(startIndex + 1)
    .filter((event) => event.type === 'LAST_WORDS' || event.type === 'LAST_WORDS_SKIPPED')
    .map((event) => (event.payload as { seat?: number }).seat)
    .filter((seat): seat is number => typeof seat === 'number');

  return {
    seats: seats as LastWordsView['seats'],
    spoken: spoken as LastWordsView['spoken'],
    current: (seats.find((seat) => !spoken.includes(seat)) ?? null) as LastWordsView['current'],
    selfSpoken: spoken.includes(ctx.self.seat),
    mode,
  };
}

/** 公开事件里「谁说过话」。 */
export function spokenSeats(ctx: ProjectedContext): number[] {
  // **只算最近一天**：跨天累加会让第二天开局时所有人都显示「已发言」（C-121）。
  // **不包含 `SHERIFF_SPEECH`**：竞选发言有独立 cursor（RFC-022 §13.2），算进来会污染
  // 第一天的正常发言进度。
  const events = ctx.publicEvents;
  let lastDayStart = -1;
  events.forEach((event, index) => {
    if (event.type === 'DAY_STARTED') lastDayStart = index;
  });

  return events
    .slice(lastDayStart + 1)
    .filter((event) => event.type === 'SPEECH' || event.type === 'SPEECH_SKIPPED')
    .map((event) => (event.payload as { seat?: number }).seat)
    .filter((seat): seat is number => typeof seat === 'number');
}

/** 竞选发言的最新一轮起点（首次竞选 / PK 会各自重置 cursor）。 */
function sheriffSpeechStartIndex(ctx: ProjectedContext): number {
  let start = 0;
  ctx.publicEvents.forEach((event, index) => {
    if (event.type === 'SHERIFF_CANDIDATES') start = index + 1;
    if (event.type === 'PHASE_CHANGED') {
      const to = (event.payload as { to?: string }).to;
      if (to === 'DAY_SHERIFF_SPEECH' || to === 'DAY_SHERIFF_PK') start = index + 1;
    }
    if (event.type === 'SHERIFF_VOTE_REVEALED') {
      const tied = (event.payload as { tied?: number[] }).tied;
      if (tied !== undefined && tied.length > 0) start = index + 1;
    }
  });
  return start;
}

/** 本轮竞选已经发过言（或跳过）的席位。 */
export function sheriffSpokenSeats(ctx: ProjectedContext): number[] {
  return ctx.publicEvents
    .slice(sheriffSpeechStartIndex(ctx))
    .filter((event) => event.type === 'SHERIFF_SPEECH' || event.type === 'SHERIFF_SPEECH_SKIPPED')
    .map((event) => (event.payload as { seat?: number }).seat)
    .filter((seat): seat is number => typeof seat === 'number');
}

/** 竞选 / PK 阶段当前该发言的席位。 */
function sheriffSpeakingSeat(ctx: ProjectedContext): number | null {
  const election = sheriffElectionOf(ctx);
  const eligible = (ctx.phase === 'DAY_SHERIFF_PK' ? election.runoff : election.candidates)
    .slice()
    .sort((a, b) => a - b);
  if (eligible.length === 0) return null;

  const spoken = new Set(sheriffSpokenSeats(ctx));
  return eligible.find((seat) => !spoken.has(seat)) ?? null;
}

/** 白天 PK 的并列者：优先读折算票（1.5 票会影响平票判定）。 */
function dayPkTiedSeats(ctx: ProjectedContext): number[] {
  let tied: number[] = [];

  for (const event of ctx.publicEvents) {
    if (event.type !== 'VOTE_REVEALED') continue;
    const payload = event.payload as {
      votes?: { target: number | 'abstain' }[];
      countedVotes?: { target: number | 'abstain'; halfVotes: number }[];
    };

    const tally = new Map<number, number>();
    if (payload.countedVotes !== undefined) {
      for (const vote of payload.countedVotes) {
        if (vote.target === 'abstain') continue;
        tally.set(vote.target, (tally.get(vote.target) ?? 0) + vote.halfVotes);
      }
    } else {
      for (const vote of payload.votes ?? []) {
        if (vote.target === 'abstain') continue;
        tally.set(vote.target, (tally.get(vote.target) ?? 0) + 1);
      }
    }

    if (tally.size === 0) {
      tied = [];
      continue;
    }
    const top = Math.max(...tally.values());
    tied = [...tally.entries()]
      .filter(([, count]) => count === top)
      .map(([seat]) => seat)
      .sort((a, b) => a - b);
  }

  return tied;
}

/** 当天发言顺序：警长定序优先，否则用 `DAY_STARTED.speechStartSeat`。 */
function daySpeechOrder(ctx: ProjectedContext): number[] {
  const events = ctx.publicEvents;
  let dayStartIndex = -1;
  events.forEach((event, index) => {
    if (event.type === 'DAY_STARTED') dayStartIndex = index;
  });

  const started = dayStartIndex === -1 ? undefined : events[dayStartIndex];
  const startSeat =
    started === undefined
      ? ctx.aliveSeats[0]
      : (started.payload as { speechStartSeat?: number }).speechStartSeat;

  if (dayStartIndex !== -1) {
    for (const event of events.slice(dayStartIndex + 1)) {
      if (event.type !== 'SHERIFF_ORDER_CHOSEN') continue;
      const payload = event.payload as { startSeat: number; direction: SpeechDirection };
      // 警长定序是当天发言顺序的权威（RFC-022 §13.3）。
      return rotateAlive(ctx.aliveSeats, payload.startSeat, payload.direction);
    }
  }

  if (startSeat === undefined) return [];
  // 没有警长定序时沿用 RFC-004 的顺时针轮转。
  return rotateAlive(ctx.aliveSeats, startSeat, 'clockwise');
}

export function rotateAlive(
  aliveSeats: readonly number[],
  startSeat: number,
  direction: SpeechDirection,
): number[] {
  const alive = [...aliveSeats].sort((a, b) => a - b);
  const pivot = alive.indexOf(startSeat);
  const rotated = pivot === -1 ? alive : [...alive.slice(pivot), ...alive.slice(0, pivot)];
  if (direction === 'counterclockwise' && rotated.length > 0) {
    return [rotated[0] as number, ...rotated.slice(1).reverse()];
  }
  return rotated;
}

/**
 * 当前发言者。
 *
 * 与引擎的发言顺序一致，所以刷新后不会错位。RFC-022 的两个新增点：
 * - 竞选 / PK 发言有独立 cursor，不写进白天的 `spoken`；
 * - `DAY_SPEECH` 必须服从 `SHERIFF_ORDER_CHOSEN` 的起点与方向。
 */
export function speakingSeat(ctx: ProjectedContext): number | null {
  if (ctx.phase === 'DAY_LAST_WORDS') {
    return lastWordsViewOf(ctx)?.current ?? null;
  }

  if (ctx.phase === 'DAY_SHERIFF_SPEECH' || ctx.phase === 'DAY_SHERIFF_PK') {
    return sheriffSpeakingSeat(ctx);
  }

  if (ctx.phase === 'DAY_SHERIFF_FINAL_SPEECH') {
    const sheriff = effectiveSheriffSeat(ctx);
    const alive: readonly number[] = ctx.aliveSeats;
    return typeof sheriff === 'number' && alive.includes(sheriff) ? sheriff : null;
  }

  if (ctx.phase === 'DAY_PK_SPEECH') {
    const tied = dayPkTiedSeats(ctx);
    if (tied.length === 0) return null;

    // 从最近一次唱票开始只数 PK 发言。
    let revealedAt = -1;
    ctx.publicEvents.forEach((event, index) => {
      if (event.type === 'VOTE_REVEALED') revealedAt = index;
    });
    const spoken = new Set(
      ctx.publicEvents
        .slice(revealedAt + 1)
        .filter((event) => event.type === 'SPEECH' || event.type === 'SPEECH_SKIPPED')
        .map((event) => (event.payload as { seat: number }).seat),
    );
    return tied.find((seat) => !spoken.has(seat)) ?? null;
  }

  if (ctx.phase !== 'DAY_SPEECH') return null;

  const spoken = new Set(spokenSeats(ctx));
  return daySpeechOrder(ctx).find((seat) => !spoken.has(seat)) ?? null;
}

export function buildBoard(ctx: ProjectedContext): BoardView {
  // 首夜竞选期间绝不能因为投影提前泄漏而显示死亡（RFC-022 §13.1）。
  const safe = maskDeathsDuringElection(ctx);
  const election = sheriffElectionOf(safe);
  const electionActive = election.phase !== null;
  const sheriff = effectiveSheriffSeat(safe);
  const lastWords = lastWordsViewOf(safe);
  const spoken = new Set(
    lastWords !== null
      ? lastWords.spoken
      : electionActive
        ? sheriffSpokenSeats(safe)
        : spokenSeats(safe),
  );
  const speaking = speakingSeat(safe);
  const withdrawn = new Set<number>(election.withdrawn);
  const alive: readonly number[] = safe.aliveSeats;
  const candidates: readonly number[] = election.candidates;
  const voters: readonly number[] = election.voters;

  return {
    seats: allKnownSeats(safe).map((seat) => ({
      seat,
      alive: alive.includes(seat),
      isSelf: seat === safe.self.seat,
      hasSpoken: spoken.has(seat),
      speaking: seat === speaking,
      sheriff: sheriff === seat,
      candidate: electionActive && candidates.includes(seat),
      voter: electionActive && voters.includes(seat),
      withdrawn: electionActive && withdrawn.has(seat),
    })),
    speakingSeat: speaking,
    aliveCount: safe.aliveSeats.length,
    day: safe.day,
    phase: safe.phase,
  };
}

/** 倒计时文案（AC-14：文字表达，不只靠颜色）。 */
export function clockText(remaining: number): string {
  const safe = Math.max(0, remaining);
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export function countdownText(remaining: number): string {
  if (remaining <= 0) return '时间到';
  if (remaining <= 10) return `最后 ${remaining} 秒`;
  return `还剩 ${remaining} 秒`;
}

/** 屏幕阅读器的整局描述（不含倒计时，避免每秒播报）。 */
export function boardAnnouncement(ctx: ProjectedContext, playback?: string): string {
  const safe = maskDeathsDuringElection(ctx);
  const speaking = speakingSeat(safe);
  const sheriff = effectiveSheriffSeat(safe);
  const sheriffText = typeof sheriff === 'number' ? `，警长 ${sheriff} 号` : '';
  return `你是 ${safe.self.seat} 号，${dayLabel(safe.day, safe.phase)}，${phaseLabel(safe.phase)}${sheriffText}${
    playback
      ? `，${playback}`
      : speaking === null
        ? ''
        : safe.phase === 'DAY_LAST_WORDS'
          ? `，轮到 ${speaking} 号发表遗言`
          : `，轮到 ${speaking} 号发言`
  }。`;
}
