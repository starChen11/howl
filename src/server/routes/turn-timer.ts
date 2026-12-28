import type { SubmitActionBody } from '@shared/api';
import type { GameState } from '@shared/domain';
import type { ChannelRegistry } from '../channels/session';
import { turnKey } from '../channels/turn';
import { loadPhaseTimers } from '../config/phase-timers';
import { nextActor, seatToSpeak } from '../orchestrator';
import { phaseTimer, type PhaseTimer } from '../project/timer';
import type { GameRecord, GameRegistry } from '../store/game-registry';

/**
 * 当前「该行动」的席位，和投影默认 `pending` 同一口径（RFC-018 / RFC-022）：
 * 狼聊 / 狼队投票时玩家自己就是行动者；其余相位取发言游标或下一名行动者。
 */
export function viewerActionActor(state: GameState, playerSeat: number): number | undefined {
  const player = state.seats.find((seat) => seat.seat === playerSeat);
  const playerIsWolf = player?.role === 'wolf' && player.alive === true;
  const playerVoteConfirmed = (state.wolfVotes ?? []).some(
    (vote) => vote.seat === playerSeat && vote.confirmed !== false,
  );
  const wolfVoting =
    (state.phase === 'NIGHT_WOLVES' || state.phase === 'NIGHT_WOLF_RUNOFF') &&
    playerIsWolf &&
    !playerVoteConfirmed;
  return (state.phase === 'NIGHT_WOLF_CHAT' || wolfVoting) && playerIsWolf
    ? playerSeat
    : (seatToSpeak(state) ?? nextActor(state));
}

/**
 * 服务端权威倒计时（RUL-17 / RUL-23）。
 *
 * 全部相位复用同一套 `phaseTimer`，没有 60 秒快路径：总时长来自可配置阶段计时。
 * 玩家本人的回合再用 `TurnGate.startedAtFor` 覆盖起点——语音播完、弹窗关闭、
 * 输入区可操作后的那一刻才起算；尚未放行时给整轮时长，不预扣等待。
 */
export function viewTimer(
  record: GameRecord,
  state: GameState,
  channels: ChannelRegistry,
): PhaseTimer | null {
  const now = Date.now();
  const life = channels.presence.get(record.gameId);
  const time = life?.now() ?? now;
  const start =
    viewerActionActor(state, record.playerSeat) === record.playerSeat
      ? (channels
          .turnFor(record.gameId)
          .startedAtFor(turnKey(state.phase, state.day, record.playerSeat), time) ?? time)
      : undefined;
  const timer = phaseTimer(record, state.phase, loadPhaseTimers(), now, start);
  if (!timer || !life) return timer;
  const delay = life.elapsedPause(start === undefined ? timer.startedAt : 0, now);
  return delay
    ? phaseTimer(record, state.phase, loadPhaseTimers(), now, timer.startedAt + delay)
    : timer;
}

/** 真人请求按收件时间判定。编排层到时确认已有意向仍直接走 registry.submit。 */
export function isLateWolfAction(
  { action, expectedVersion }: SubmitActionBody,
  record: GameRecord,
  registry: GameRegistry,
  channels: ChannelRegistry,
): boolean {
  const chat = action.type === 'WOLF_CHAT' || action.type === 'WOLF_READY';
  const vote = action.type === 'WOLF_VOTE' || action.type === 'WOLF_VOTE_CONFIRM';
  if (!chat && !vote) return false;

  const state = registry.stateOf(record);
  // 旧版本和重发仍由提交入口按原契约区分两种 409。
  if (expectedVersion !== state.seq) return false;
  if (chat && state.phase !== 'NIGHT_WOLF_CHAT') return false;
  if (vote && state.phase !== 'NIGHT_WOLVES' && state.phase !== 'NIGHT_WOLF_RUNOFF') return false;
  if (!state.seats.some((s) => s.seat === record.playerSeat && s.alive && s.role === 'wolf'))
    return false;
  return viewTimer(record, state, channels)?.remainingSeconds === 0;
}
