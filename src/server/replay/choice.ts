import type { SeatId } from '@shared/domain';
import type { Action } from '@shared/actions';

/** 两种对局以相同方式记录本次决定的选择，与模型给出的判断依据分开。 */
export function choiceOf(decided: Action) {
  const rawTarget = 'target' in decided ? decided.target : undefined;
  // `AI_THOUGHT.target` 只接座位或弃权；`tear` 之类的选择走 `detail`（RFC-022 复盘）。
  const thoughtTarget: SeatId | 'abstain' | undefined =
    typeof rawTarget === 'number'
      ? rawTarget
      : rawTarget === 'abstain'
        ? 'abstain'
        : decided.type === 'SHERIFF_ORDER'
          ? decided.startSeat
          : undefined;
  const detail =
    decided.type === 'SHERIFF_SIGNUP'
      ? decided.run
        ? '上警'
        : '不上警'
      : decided.type === 'SHERIFF_WITHDRAW'
        ? decided.withdraw
          ? '退水'
          : '留在警上'
        : decided.type === 'BADGE_TRANSFER' && decided.target === 'tear'
          ? '撕毁警徽'
          : decided.type === 'SHERIFF_ORDER'
            ? `方向：${decided.direction === 'clockwise' ? '顺时针' : '逆时针'}`
            : undefined;

  return {
    decisionAction: decided.type,
    ...(thoughtTarget === undefined ? {} : { target: thoughtTarget }),
    ...(detail === undefined ? {} : { detail }),
  };
}
