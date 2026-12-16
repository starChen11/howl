import { describe, expect, it } from 'vitest';

import type { Action } from '@shared/actions';
import { ACTION_TYPES } from '@shared/actions';
import type { GameState } from '@shared/domain';

import type { Modifier } from '@engine/effects';
import { applyModifiers } from '@engine/effects';
import { createEngine, DEFAULT_HANDLERS, reduce, step } from '@engine/step';
import { DEFAULT_APPLIERS } from '@engine/step';
import { DEFAULT_TRANSITIONS } from '@engine/transitions';

import { lobbyState, startActionOf, startedState } from '../fixtures/states';

/**
 * AC-1 / AC-2：`reduce` 与 `step` 的关系，以及 `step` 的纯函数性。
 *
 * 这两条是引擎的地基。`reduce === step.state` 不是靠两条代码路径对齐出来的，
 * 而是因为 `step` 只会把事件交给 `applyEvent` 折叠（见 `src/engine/step.ts`）。
 */

/**
 * 覆盖全部 18 个 action 类型的样本；只有 `START` 在 RFC-002 的允许集合内，其余走拒绝路径。
 *
 * `satisfies Record<Action['type'], Action>` 是编译期穷举：`Action['type']` 新增一个类型
 * 而这里没补样本，`pnpm typecheck` 直接失败。下面的运行期用例再断言键集合与 `ACTION_TYPES`
 * 双向等值，防止只改类型 / 清单的一侧。
 */
const SAMPLE_ACTIONS_BY_TYPE = {
  START: { type: 'START', ts: 1_000, seed: 20_261_117, mode: 'slaughter-side', playerSeat: 3 },
  WOLF_CHAT: { type: 'WOLF_CHAT', ts: 1_001, seat: 1, text: '今夜刀 2 号' },
  WOLF_READY: { type: 'WOLF_READY', ts: 1_002, seat: 1 },
  WOLF_KILL: { type: 'WOLF_KILL', ts: 1_003, seat: 1, target: 2 },
  WOLF_VOTE: { type: 'WOLF_VOTE', ts: 1_004, seat: 1, target: 2 },
  WOLF_VOTE_CONFIRM: { type: 'WOLF_VOTE_CONFIRM', ts: 1_005, seat: 1 },
  SEER_CHECK: { type: 'SEER_CHECK', ts: 1_006, seat: 4, target: 5 },
  WITCH_ACT: { type: 'WITCH_ACT', ts: 1_007, seat: 5, potion: 'none' },
  HUNTER_SHOOT: { type: 'HUNTER_SHOOT', ts: 1_008, seat: 6 },
  SPEECH: { type: 'SPEECH', ts: 1_009, seat: 2, text: '我是好人' },
  SPEECH_SKIP: { type: 'SPEECH_SKIP', ts: 1_010, seat: 2 },
  VOTE: { type: 'VOTE', ts: 1_011, seat: 2, target: 'abstain' },
  SELF_EXPOSE: { type: 'SELF_EXPOSE', ts: 1_012, seat: 1 },
  SHERIFF_SIGNUP: { type: 'SHERIFF_SIGNUP', ts: 1_013, seat: 1, run: true },
  SHERIFF_WITHDRAW: { type: 'SHERIFF_WITHDRAW', ts: 1_014, seat: 1, withdraw: true },
  SHERIFF_VOTE: { type: 'SHERIFF_VOTE', ts: 1_015, seat: 2, target: 3 },
  BADGE_TRANSFER: { type: 'BADGE_TRANSFER', ts: 1_016, seat: 3, target: 'tear' },
  SHERIFF_ORDER: {
    type: 'SHERIFF_ORDER',
    ts: 1_017,
    seat: 3,
    startSeat: 4,
    direction: 'clockwise',
  },
} satisfies Record<Action['type'], Action>;

const SAMPLE_ACTIONS: readonly Action[] = Object.values(SAMPLE_ACTIONS_BY_TYPE);

describe('AC-1 · reduce(s, a) 与 step(s, a).state 深度相等', () => {
  it('样本与 ACTION_TYPES 双向穷举（18 个类型一个不漏）', () => {
    expect(Object.keys(SAMPLE_ACTIONS_BY_TYPE).sort()).toEqual([...ACTION_TYPES].sort());
    expect(SAMPLE_ACTIONS).toHaveLength(ACTION_TYPES.length);
  });

  it.each(SAMPLE_ACTIONS.map((action) => [action.type, action] as const))('%s', (_type, action) => {
    const state = lobbyState();

    expect(reduce(state, action)).toEqual(step(state, action).state);
  });

  it('在已开局的状态上同样成立（拒绝路径）', () => {
    const state = startedState();
    const action = SAMPLE_ACTIONS_BY_TYPE.SEER_CHECK;

    expect(reduce(state, action)).toEqual(step(state, action).state);
  });
});

describe('AC-2 · step 是纯函数', () => {
  it('同一 (state, action) 两次调用返回深度相等的结果', () => {
    const state = lobbyState();
    const action = startActionOf(state);

    const first = step(state, action);
    const second = step(state, action);

    expect(first.state).toEqual(second.state);
    expect(first.events).toEqual(second.events);
  });

  it('不修改传入的 state（冻结后调用不抛错）', () => {
    const state = lobbyState();
    const frozen: GameState = Object.freeze(structuredClone(state));

    expect(() => step(frozen, startActionOf(state))).not.toThrow();
    // 原对象一个字段都没变
    expect(frozen).toEqual(state);
  });

  it('不修改传入的 action', () => {
    const state = lobbyState();
    const action = startActionOf(state);
    const snapshot = structuredClone(action);

    step(state, action);

    expect(action).toEqual(snapshot);
  });

  it('不同 seed 得到不同发牌（防止把 seed 忽略掉也能通过）', () => {
    const a = lobbyState({ seed: 1 });
    const b = lobbyState({ seed: 2 });

    expect(a.seats.map((seat) => seat.role)).not.toEqual(b.seats.map((seat) => seat.role));
  });
});

describe('N9 · modifier 通过 step 的入口传到 handler', () => {
  it('传给 step 的 modifiers 会出现在 handler 的 context 里', () => {
    const seen: string[] = [];
    const modifier: Modifier = (point, state, effects) => {
      seen.push(`${point}@${state.phase}`);
      return [
        ...effects,
        {
          id: 'injected',
          source: 'extension',
          type: 'noop',
          target: null,
          payload: {},
          order: 900,
        },
      ];
    };

    // 自定义 handler **真的调用 applyModifiers**（RFC-003 的结算 handler 就是这么写的），
    // 把产出效果的数量写进事件。这样断言走的是完整链路：step → handler → applyModifiers，
    // 而不是在测试里直接调一次夹具（评审 Round 2 指出原写法没经过 step）。
    const engine = createEngine({
      transitions: DEFAULT_TRANSITIONS,
      handlers: {
        START: (state, action, context) => {
          const effects = applyModifiers('VOTE_RESOLVE', state, [], context.modifiers);
          return [
            {
              type: 'REJECTED',
              visibleTo: 'public',
              payload: {
                actionType: action.type,
                code: `EFFECTS_${effects.length}`,
                message: '',
              },
            },
          ];
        },
      },
      appliers: {},
    });

    const lobby = lobbyState();
    const action = startActionOf(lobby);

    expect(engine.step(lobby, action).events[0]?.payload).toMatchObject({ code: 'EFFECTS_0' });

    seen.length = 0;
    expect(engine.step(lobby, action, [modifier]).events[0]?.payload).toMatchObject({
      code: 'EFFECTS_1',
    });
    expect(seen).toEqual(['VOTE_RESOLVE@LOBBY']);
  });
});

describe('N11 · 一个 action 产出多条事件时 seq 仍然连续', () => {
  it('handler 返回 3 个草稿，seq 为 +1 / +2 / +3 且状态 seq 跟上', () => {
    const engine = createEngine({
      transitions: DEFAULT_TRANSITIONS,
      handlers: {
        START: (_state, action) => [
          {
            type: 'REJECTED',
            visibleTo: 'public',
            payload: { actionType: action.type, code: 'C1', message: '' },
          },
          {
            type: 'REJECTED',
            visibleTo: 'public',
            payload: { actionType: action.type, code: 'C2', message: '' },
          },
          {
            type: 'REJECTED',
            visibleTo: 'public',
            payload: { actionType: action.type, code: 'C3', message: '' },
          },
        ],
      },
      appliers: {},
    });

    const lobby = lobbyState();
    const result = engine.step(lobby, startActionOf(lobby));

    expect(result.events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(result.state.seq).toBe(3);
  });
});

describe('createEngine · 注入能力', () => {
  it('可以注入自定义 transitions 与 handlers，且不影响默认实例', () => {
    const engine = createEngine({
      transitions: { ...DEFAULT_TRANSITIONS, LOBBY: [] },
      handlers: DEFAULT_HANDLERS,
      appliers: DEFAULT_APPLIERS,
    });

    const state = lobbyState();
    const viaCustom = engine.step(state, startActionOf(state));
    const viaDefault = step(state, startActionOf(state));

    expect(viaCustom.events[0]?.type).toBe('REJECTED');
    expect(viaDefault.events[0]?.type).toBe('GAME_STARTED');
  });
});
