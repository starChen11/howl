import type { PendingDecision, ProjectedContext } from '@shared/project';
import type { BoardView, SeatView } from './game-state';
import type { Announcement } from './voice';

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
  check: '查验',
  witch: '决定是否用药',
};

/** 只改变展示。提交、计时和轮次仍以投影为准，狼队并行操作不标成待接手。 */
export function presentTurn(
  board: BoardView,
  ctx: ProjectedContext,
  voice: { active: boolean; current: Announcement | null; blocksTurn: boolean },
) {
  if (!voice.active) return { seats: board.seats, caption: undefined, notice: undefined };
  const speaker = voice.current?.seat;
  const playing = speaker === undefined ? '准备播报' : speaker + ' 号播报中';
  const next = board.speakingSeat;
  const mine = voice.blocksTurn && (next === ctx.self.seat || ctx.pending != null);
  const action =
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
    notice: notice ? playing + '，' + notice : playing,
  };
}
