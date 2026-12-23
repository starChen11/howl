import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SEAT_IDS } from '@shared/domain';
import type { Claim, GameEventMap } from '@shared/events';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { project } from '@server/project';
import type { GameRecord, GameRegistry } from '@server/store/game-registry';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const claim: Claim = {
  role: 'seer',
  checks: [{ target: 5, result: 'wolf' }],
  accuses: [{ target: 7, as: 'seer' }],
};

const ACTION_EVENTS = {
  SPEECH: 'SHERIFF_SPEECH',
  WOLF_CHAT: 'WOLF_CHAT_POSTED',
  WOLF_READY: 'WOLF_READY_MARKED',
} as const;

type Adopted = Pick<GameEventMap['AI_THOUGHT'], 'seat' | 'reason' | 'claim'> & {
  decisionAction: keyof typeof ACTION_EVENTS;
};

function expectThoughts(registry: GameRegistry, record: GameRecord, expected: Adopted[]) {
  const { events } = record;
  const thoughts = events.filter((event) => event.type === 'AI_THOUGHT');
  expect(thoughts).toHaveLength(expected.length);
  for (const [i, chosen] of expected.entries()) {
    const thought = thoughts[i];
    if (!thought) throw new Error('缺少采纳的判断');
    const { seat, decisionAction } = chosen;
    const phase = decisionAction === 'SPEECH' ? 'DAY_SHERIFF_SPEECH' : 'NIGHT_WOLF_CHAT';
    // 提交后的版本包含动作引起的自动转场。跳过转场后，必须能找到同一席的真实动作。
    const last = events[thought.seq - 2];
    const action = last?.type === 'PHASE_CHANGED' ? events[thought.seq - 3] : last;
    expect(action).toMatchObject({ type: ACTION_EVENTS[decisionAction], payload: { seat } });
    expect(thought.visibleTo).toBe(`self:${seat}`);
    expect(thought.payload).toEqual({ ...chosen, phase, decisionSeq: last?.seq });
  }
  const state = registry.stateOf(record);
  for (const observer of SEAT_IDS) {
    const ctx = project({ state, events, observer, pending: null });
    expect(ctx.publicEvents.some((e) => e.type === 'AI_THOUGHT')).toBe(false);
    const own = ctx.privateEvents.filter((e) => e.type === 'AI_THOUGHT');
    expect(own.map((event) => event.payload)).toMatchObject(
      expected.filter(({ seat }) => seat === observer),
    );
  }
}

describe('RFC-006 C-450 · 只保留实际生效的结构化理由', () => {
  it('只有理由没有动作时，系统补上的竞选发言不能继承理由', async () => {
    const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const { record } = await runGame({
      ...deps,
      decide: async () => ({
        action: undefined,
        degraded: true,
        thought: { reason: '未采用', claim },
      }),
    });
    expect(record.events.slice(state.seq).map((event) => event.type)).toEqual([
      'SHERIFF_SPEECH',
      'DEGRADED',
    ]);
    expectThoughts(deps.registry, record, []);
  });

  it('查验补位只记入预言家频道，不给狼人玩家发送故障和座号', async () => {
    const { deps, state } = await table('NIGHT_SEER', 1);
    const degraded = vi.fn();
    const { record } = await runGame({
      ...deps,
      output: { ...deps.output, degraded },
      decide: async () => ({ action: undefined, degraded: true }),
    });
    const events = record.events.slice(state.seq);
    expect(events.some((event) => event.type === 'SEER_CHECKED')).toBe(true);
    expect(events.filter((event) => event.type === 'DEGRADED')).toMatchObject([
      { visibleTo: 'seer', payload: { phase: 'NIGHT_SEER' } },
    ]);
    expect(degraded).not.toHaveBeenCalled();
    expectThoughts(deps.registry, record, []);
  });

  it.each([
    ['直接发言', false],
    ['自曝被拒后改选发言', true],
  ] as const)('2 号竞选时%s，只保留最终发言的判断', async (_path, retry) => {
    const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const speech = '五号查杀。';
    const reason = '通过警上发言争取警徽';
    const decide = modelAgent(deps.gameId, ({ selection }) =>
      retry && selection === 1
        ? { action: 'expose', reason: '被拒绝的动机', claim: { role: 'wolf' } }
        : { action: 'speak', speech, reason, claim },
    );
    const before = state.seq;
    const { record } = await runGame({ ...deps, decide, phaseTimers: DEFAULT_PHASE_TIMERS });
    expect(callsOf(record.gameId)).toMatchObject(
      (retry ? [1, 2] : [1]).map((selection) => ({
        seat: 2,
        seq: before,
        selection,
        attempt: 1,
        ok: true,
      })),
    );
    const events = record.events.slice(before);
    expect(events.filter((e) => e.type === 'REJECTED')).toMatchObject(
      retry ? [{ payload: { actionType: 'SELF_EXPOSE', code: 'NOT_A_WOLF' } }] : [],
    );
    expect(events.some((e) => e.type === 'DEGRADED')).toBe(false);
    const speeches = events.filter((e) => e.type === 'SHERIFF_SPEECH');
    expect(speeches).toMatchObject([{ payload: { seat: 2, text: speech } }]);
    expectThoughts(deps.registry, record, [{ seat: 2, decisionAction: 'SPEECH', reason, claim }]);
  });

  it('三狼各发言、再各自主动准备，最后一人的判断紧跟转场', async () => {
    const { deps, state } = await table('NIGHT_WOLF_CHAT', 2);
    const decide = modelAgent(deps.gameId, ({ ctx, instruction }) => {
      const { seat } = ctx.self;
      return instruction === undefined
        ? { action: 'chat', speech: `${seat} 号建议刀五`, reason: `${seat} 号开场`, claim }
        : { action: 'ready', reason: `${seat} 号同意` };
    });
    const wolves = state.seats.filter((seat) => seat.role === 'wolf');
    expect(wolves).toHaveLength(3);
    const { record } = await runGame({
      ...deps,
      decide,
      wolfAiReady: 'model',
      phaseTimers: DEFAULT_PHASE_TIMERS,
    });
    const { events } = record;
    expect(callsOf(deps.gameId)).toMatchObject(
      [...wolves, ...wolves].map(({ seat }) => ({ seat, selection: 1, attempt: 1, ok: true })),
    );
    const chats = events.filter((e) => e.type === 'WOLF_CHAT_POSTED');
    const ready = events.filter((e) => e.type === 'WOLF_READY_MARKED');
    const transition = events.find((e) => e.type === 'PHASE_CHANGED');
    expect(chats).toMatchObject(
      wolves.map(({ seat }) => ({ payload: { seat, text: `${seat} 号建议刀五` } })),
    );
    expect(ready).toMatchObject(wolves.map(({ seat }) => ({ payload: { seat } })));
    expect(transition?.payload).toEqual({ from: 'NIGHT_WOLF_CHAT', to: 'NIGHT_WOLVES' });
    expect(events.some((e) => e.type === 'DEGRADED' || e.type === 'REJECTED')).toBe(false);
    expect(events.slice(-3).map((e) => e.type)).toEqual([
      'WOLF_READY_MARKED',
      'PHASE_CHANGED',
      'AI_THOUGHT',
    ]);
    expectThoughts(deps.registry, record, [
      ...wolves.map(({ seat }) => ({
        seat,
        decisionAction: 'WOLF_CHAT' as const,
        reason: `${seat} 号开场`,
        claim,
      })),
      ...wolves.map(({ seat }) => ({
        seat,
        decisionAction: 'WOLF_READY' as const,
        reason: `${seat} 号同意`,
      })),
    ]);
  });

  it('开场被忽略的准备决定不能成为系统自动准备的动机', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 2);
    const decide = modelAgent(deps.gameId, () => ({
      action: 'ready',
      reason: '过早的准备',
      claim,
    }));
    const { record } = await runGame({
      ...deps,
      decide,
      wolfAiReady: 'auto',
      wolfReadyMs: 0,
      phaseTimers: DEFAULT_PHASE_TIMERS,
    });
    expect(callsOf(record.gameId)).toHaveLength(3);
    expect(record.events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    expectThoughts(deps.registry, record, []);
  });

  it('玩家参聊后，采纳跟聊和最终意见，滤掉重复消息与系统代为准备的理由', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 1);
    const spoke = new Set<number>();
    let repeats = 0;
    const decide = modelAgent(deps.gameId, ({ ctx, instruction }) => {
      const seat = ctx.self.seat;
      if (instruction !== undefined)
        return seat === 4
          ? { action: 'ready', reason: '四号确认' }
          : { action: 'chat', speech: '可以考虑六号', reason: '八号最终意见' };
      if (!spoke.has(seat)) {
        spoke.add(seat);
        return { action: 'chat', speech: `${seat} 号建议刀五`, reason: `${seat} 号开场` };
      }
      if (seat === 4) return { action: 'chat', speech: '再听听', reason: '四号跟聊' };
      repeats++;
      return { action: 'chat', speech: '8 号建议刀五', reason: '重复消息' };
    });
    let reads = 0;
    const { record } = await runGame({
      ...deps,
      decide,
      wolfAiReady: 'model',
      phaseTimers: DEFAULT_PHASE_TIMERS,
      input: {
        async read() {
          if (reads >= 2) throw new Error('全员准备后不应继续等待输入');
          return ++reads === 1 ? { kind: 'speak', text: '我想换个目标' } : { kind: 'skip' };
        },
        close() {},
      },
    });
    expect(repeats).toBeGreaterThan(0);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toHaveLength(5);
    expect(record.events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    expectThoughts(deps.registry, record, [
      { seat: 4, decisionAction: 'WOLF_CHAT', reason: '4 号开场' },
      { seat: 8, decisionAction: 'WOLF_CHAT', reason: '8 号开场' },
      { seat: 4, decisionAction: 'WOLF_CHAT', reason: '四号跟聊' },
      { seat: 4, decisionAction: 'WOLF_READY', reason: '四号确认' },
      { seat: 8, decisionAction: 'WOLF_CHAT', reason: '八号最终意见' },
    ]);
  });
});
