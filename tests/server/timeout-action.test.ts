import { describe, expect, it } from 'vitest';

import { timeoutActionFor, type ActorState } from '@server/orchestrator';

/**
 * CR-020 / RUL-22：限时阶段到点用 `timeoutActionFor` 的合法默认动作收尾。
 *
 * 之前只有 DAY_VOTE 的「AI 永不返回」集成用例，逐相位的默认动作没有直接回归锁。
 */
function state(phase: string, extra: Partial<ActorState> = {}): ActorState {
  return {
    phase,
    seats: [
      { seat: 1, alive: true, role: 'seer' },
      { seat: 2, alive: true, role: 'villager' },
      { seat: 5, alive: true, role: 'wolf' },
    ],
    ...extra,
  };
}

describe('CR-020 / RUL-22 · timeoutActionFor 的逐相位合法默认动作', () => {
  it.each([
    ['DAY_SPEECH', 1, { type: 'SPEECH_SKIP', ts: 123, seat: 1 }],
    ['DAY_PK_SPEECH', 1, { type: 'SPEECH_SKIP', ts: 123, seat: 1 }],
    ['DAY_VOTE', 1, { type: 'VOTE', ts: 123, seat: 1, target: 'abstain' }],
    ['DAY_VOTE_RUNOFF', 1, { type: 'VOTE', ts: 123, seat: 1, target: 2 }],
    ['NIGHT_SEER', 1, { type: 'SEER_CHECK', ts: 123, seat: 1, target: 2 }],
    ['NIGHT_WITCH', 1, { type: 'WITCH_ACT', ts: 123, seat: 1, potion: 'none' }],
    [
      'NIGHT_WOLVES',
      1,
      { type: 'WOLF_VOTE', ts: 123, seat: 1, target: 'abstain', confirmed: true },
    ],
    ['NIGHT_WOLF_RUNOFF', 1, { type: 'WOLF_VOTE', ts: 123, seat: 1, target: 2, confirmed: true }],
  ] as const)('%s 到点的默认动作合法且确定', (phase, seat, expected) => {
    const extra =
      phase === 'DAY_VOTE_RUNOFF'
        ? { runoff: [2, 5] }
        : phase === 'NIGHT_WOLF_RUNOFF'
          ? { wolfRunoff: [2, 5] }
          : {};
    expect(timeoutActionFor(state(phase, extra), seat, 123)).toEqual(expected);
  });

  it('RFC-022 的交互相位仍委托 defaultActionFor（例：上警超时 = 不上警）', () => {
    expect(timeoutActionFor(state('DAY_SHERIFF_SIGNUP'), 1, 123)).toEqual({
      type: 'SHERIFF_SIGNUP',
      ts: 123,
      seat: 1,
      run: false,
    });
  });

  it('缺少重投候选时不猜一个非法目标', () => {
    expect(timeoutActionFor(state('DAY_VOTE_RUNOFF', { runoff: [] }), 1, 123)).toBeUndefined();
    expect(
      timeoutActionFor(state('NIGHT_WOLF_RUNOFF', { wolfRunoff: [] }), 1, 123),
    ).toBeUndefined();
  });
});
