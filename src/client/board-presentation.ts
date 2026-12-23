import type { WolfTurn } from './wolf-turn';
import type { PendingDecision, ProjectedContext } from '@shared/project';
import type { Ballot } from './ballot';
import type { BoardView, SeatView } from './game-state';
import type { Announcement } from './voice';
import {
  hasPendingSheriffChoice,
  ownWithdrawalDecision,
  sheriffElectionOf,
  sheriffOrderOptions,
} from './sheriff-state';

export type PresentedSeat = SeatView & { cue?: 'playing' | 'waiting' };

export function seatStatus(seat: PresentedSeat): string {
  if (seat.cue) {
    const state = seat.cue === 'playing' ? '播报中' : '待接手';
    return seat.alive ? state : state + ' · 已出局';
  }
  if (seat.speaking) return seat.alive ? '正在发言' : '发表遗言 · 已出局';
  if (seat.hasSpoken) return seat.alive ? '已发言' : '已发言 · 已出局';
  return seat.alive ? '未发言' : '已出局';
}

const actions: Partial<Record<NonNullable<PendingDecision>, string>> = {
  speak: '发言',
  'last-words': '发表遗言',
  vote: '投票',
  'sheriff-vote': '投票',
  'sheriff-runoff': '重投',
  'sheriff-signup': '决定是否上警',
  'sheriff-withdraw': '决定是否退水',
  'sheriff-order': '选择发言顺序',
  'badge-transfer': '处理警徽',
  shoot: '决定是否开枪',
  kill: '选择目标',
  check: '查验',
  witch: '决定是否用药',
};

/** 只改变展示。提交、计时和轮次仍以投影为准，狼队并行操作不标成待接手。 */
export function presentTurn(
  board: BoardView,
  ctx: ProjectedContext,
  voice: {
    active: boolean;
    current: Announcement | null;
    blocksTurn: boolean;
    pendingCount: number;
  },
  {
    ballot,
    deciding,
    blockingOpen,
    remaining,
  }: { ballot: Ballot | null; deciding: boolean; blockingOpen: boolean; remaining: number | null },
) {
  const ballotAction = ballot ? (deciding ? (ballot.runoff ? '重投' : '投票') : null) : undefined;
  if (!voice.active) {
    if (!ballot && !blockingOpen) {
      const choice = personalChoice(ctx);
      const caption = choice ? (remaining === 0 ? '正在结算' : '请' + actions[choice]) : undefined;
      return { seats: board.seats, caption, notice: caption };
    }
    const caption = ballot && !blockingOpen ? ballotCaption(ballot, deciding) : undefined;
    // 回执和核对区已有各自的状态播报，避免重复朗读。
    return {
      seats: board.seats,
      caption,
      notice: deciding || ballot?.stage === 'sending' ? caption : undefined,
    };
  }
  const speaker = voice.current?.seat;
  const playing = speaker === undefined ? '准备播报' : speaker + ' 号播报中';
  const next = board.speakingSeat;
  const mine =
    voice.blocksTurn &&
    (ballotAction === undefined
      ? next === ctx.self.seat || ctx.pending != null
      : ballotAction !== null);
  const action =
    ballotAction ??
    (ctx.pending && actions[ctx.pending]) ??
    (board.phase === 'DAY_LAST_WORDS' ? '发表遗言' : next !== null ? '发言' : '操作');
  const later = mine ? '你待接手' : next !== null ? next + ' 号待接手' : '';
  const notice = mine
    ? '结束后请你' + action
    : next !== null
      ? '结束后由 ' + next + ' 号' + action
      : '';
  const seats = board.seats.map((seat): PresentedSeat => {
    if (seat.seat === speaker) return { ...seat, speaking: true, cue: 'playing' };
    if (seat.seat === next || (mine && seat.isSelf))
      return { ...seat, speaking: false, cue: 'waiting' };
    return { ...seat, speaking: false };
  });
  return {
    seats,
    caption: later ? playing + ' · ' + later : playing,
    notice: [playing, voice.pendingCount > 0 ? '还有 ' + voice.pendingCount + ' 条' : '', notice]
      .filter(Boolean)
      .join('，'),
  };
}

/** 无待听台词后，顶栏和读屏都沿用当前这张票的状态，不再沿用没有发言人的「等待」。 */
function ballotCaption(ballot: Ballot, deciding: boolean) {
  switch (ballot.stage) {
    case 'received':
      return '已锁票';
    case 'checking':
      return '正在核对';
    case 'sending':
      return '正在提交';
    case 'ready':
      return deciding ? (ballot.runoff ? '请重投' : '请投票') : '正在计票';
    case 'inactive':
      return undefined;
  }
}

/** 与行动区使用同一份本人投影。上警与退水可同时表态，不能只看当前 pending。 */
function personalChoice(ctx: ProjectedContext) {
  const { self, phase, pending } = ctx;
  if (phase === 'DAY_SHERIFF_SIGNUP') {
    return self.alive && !sheriffElectionOf(ctx).signups.some((s) => s.seat === self.seat)
      ? 'sheriff-signup'
      : null;
  }
  if (phase === 'DAY_SHERIFF_WITHDRAW') {
    return sheriffElectionOf(ctx).candidates.includes(self.seat) &&
      ownWithdrawalDecision(ctx) === undefined
      ? 'sheriff-withdraw'
      : null;
  }
  if (phase === 'DAY_SHERIFF_ORDER')
    return hasPendingSheriffChoice(ctx) && sheriffOrderOptions(ctx).length ? 'sheriff-order' : null;
  if (phase === 'DAY_BADGE_TRANSFER') return hasPendingSheriffChoice(ctx) ? 'badge-transfer' : null;
  return pending === 'shoot' || pending === 'check' || pending === 'witch' || pending === 'kill'
    ? pending
    : null;
}

/** 并行的狼票不覆盖当前播报者。 */
export function turnCaption(
  playback: string | undefined,
  wolf: WolfTurn | null,
  remaining: number | null,
) {
  if (!wolf) return playback;
  const status = wolfCaption(wolf, remaining);
  return playback ? playback + ' · ' + status : status;
}
function wolfCaption(wolf: WolfTurn, remaining: number | null) {
  if (remaining === 0 || wolf.expired) return '狼队结算中';
  if (wolf.stage === 'checking') return '核对中';
  if (wolf.stage === 'sending') return '提交中';
  if (wolf.pending === 'chat') return wolf.selfReady ? '已准备' : '可讨论';
  if (wolf.own?.confirmed) return '狼票已确认';
  if (wolf.own) return '狼票待确认';
  return wolf.pending === 'wolf-runoff' ? '请重投狼票' : '请投狼票';
}
