import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { scriptedAgent } from '@server/ai/agent';
import { TurnGate, turnKey } from '@server/channels/turn';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { nextActor, runGame, type OrchestratorDeps } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

type Input = Parameters<OrchestratorDeps['decide']>[0];
type Phase =
  | 'NIGHT_WOLF_CHAT'
  | 'NIGHT_WOLVES'
  | 'NIGHT_SEER'
  | 'DAY_SHERIFF_SIGNUP'
  | 'DAY_SHERIFF_SPEECH'
  | 'DAY_SHERIFF_WITHDRAW';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** 真实提交到目标相位。种子 3 的 1 号是狼，2 号不是狼。 */
async function table(phase: Phase, playerSeat: 1 | 2 = 1) {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  let game = await registry.createGame(session, { seed: 3, mode: 'slaughter-side', playerSeat });
  const state = () => registry.stateOf(game);
  async function play(action: Action) {
    const result = await registry.submit(session, game, action, state().seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    game = result.record;
  }
  const wolves = state().seats.filter((seat) => seat.role === 'wolf');
  if (phase !== 'NIGHT_WOLF_CHAT') {
    for (const { seat } of wolves) await play({ type: 'WOLF_READY', ts: Date.now(), seat });
  }
  if (state().phase !== phase) {
    for (const { seat } of wolves)
      await play({ type: 'WOLF_VOTE', ts: Date.now(), seat, target: 'abstain' });
  }
  if (state().phase !== phase) {
    const seer = state().seats.find(({ role }) => role === 'seer');
    const witch = state().seats.find(({ role }) => role === 'witch');
    if (!seer || !witch) throw new Error('缺少神职');
    await play({ type: 'SEER_CHECK', ts: Date.now(), seat: seer.seat, target: 1 });
    await play({ type: 'WITCH_ACT', ts: Date.now(), seat: witch.seat, potion: 'none' });
  }
  if (phase === 'DAY_SHERIFF_SPEECH' || phase === 'DAY_SHERIFF_WITHDRAW') {
    for (const { seat } of state().seats) {
      await play({ type: 'SHERIFF_SIGNUP', ts: Date.now(), seat, run: seat === 2 || seat === 3 });
    }
    await vi.advanceTimersByTimeAsync(22_000);
    await play({ type: 'SPEECH_SKIP', ts: Date.now(), seat: 2 });
    if (phase === 'DAY_SHERIFF_WITHDRAW')
      await play({ type: 'SPEECH_SKIP', ts: Date.now(), seat: 3 });
  }
  expect(state().phase).toBe(phase);
  const deps = {
    registry,
    session,
    gameId: game.gameId,
    maxSteps: 1,
    input: {
      async read() {
        return { kind: 'skip' as const };
      },
      close() {},
    },
    output: { emit: vi.fn(), async flush() {} },
  };
  return { deps, state: state(), start: Date.now(), play };
}

describe('RFC-006 · 从决策前的版本和原阶段起点计算剩余时限', () => {
  it('查验只剩 137 毫秒，原截止点以 TimeoutError 中止在途决策并结算', async () => {
    const { deps, state, start } = await table('NIGHT_SEER');
    await vi.advanceTimersByTimeAsync(776);
    const calls: Input[] = [];
    const running = runGame({
      ...deps,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, seerMs: 913 },
      decide(input) {
        calls.push(input);
        return new Promise(() => {});
      },
    });
    await vi.advanceTimersByTimeAsync(136);
    expect(calls[0]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect.soft(calls[0]?.signal?.reason).toMatchObject({ name: 'TimeoutError' });
    expect
      .soft(calls[0]?.decisionWindow)
      .toEqual({ seq: state.seq, startedAt: start + 776, deadlineAt: start + 913 });
    await vi.advanceTimersByTimeAsync(1_000);
    const { record } = await running;
    expect(calls).toHaveLength(1);
    const checks = record.events.filter((event) => event.type === 'SEER_CHECKED');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.ts).toBe(start + 913);
  });

  it.each([DEFAULT_PHASE_TIMERS.seerMs, 86_400_000])(
    '阶段开始后 %i 毫秒恢复，已到期不再启动模型',
    async (elapsed) => {
      const { deps } = await table('NIGHT_SEER');
      await vi.advanceTimersByTimeAsync(elapsed);
      const decide = vi.fn(scriptedAgent);
      const { record } = await runGame({ ...deps, decide });
      expect(decide).not.toHaveBeenCalled();
      expect(record.events).toContainEqual(
        expect.objectContaining({
          type: 'DEGRADED',
          payload: expect.objectContaining({ reason: 'timeout' }),
        }),
      );
    },
  );

  it.each(['DAY_SHERIFF_SIGNUP', 'DAY_SHERIFF_WITHDRAW'] as const)(
    '%s 连续两次引擎拒绝沿用常规报错，不能重新启动第三次选择',
    async (phase) => {
      const { deps } = await table(phase);
      const calls: Input[] = [];
      await expect(
        runGame({
          ...deps,
          maxSteps: 3,
          async decide(input) {
            if (input.seat !== 2) return scriptedAgent(input);
            calls.push(input);
            return { action: { type: 'SPEECH_SKIP', seat: 2, ts: Date.now() } };
          },
        }),
      ).rejects.toThrow('PHASE_MISMATCH');
      expect(calls).toHaveLength(2);
      expect(calls[1]?.decisionWindow).toBe(calls[0]?.decisionWindow);
      expect(calls[1]?.engineRetry).toBe(true);
    },
  );

  it('中途恢复上警，已经表态的席位不重复预取或重选', async () => {
    const { deps, play } = await table('DAY_SHERIFF_SIGNUP');
    await play({ type: 'SHERIFF_SIGNUP', seat: 2, run: false, ts: Date.now() });
    const calls: number[] = [];
    const { record } = await runGame({
      ...deps,
      async decide(input) {
        calls.push(input.seat);
        return scriptedAgent(input);
      },
    });
    expect(calls).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(record.events.filter((event) => event.type === 'REJECTED')).toHaveLength(0);
  });

  it('警上发言从上一位过麦起算。定时器尚未回调也拒绝过期增量和结果', async () => {
    const { deps, state, start } = await table('DAY_SHERIFF_SPEECH');
    await vi.advanceTimersByTimeAsync(1_600);
    const calls: Input[] = [];
    const { record } = await runGame({
      ...deps,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, sheriffSpeechMs: 2_000 },
      async decide(input) {
        calls.push(input);
        input.onSpeechDelta?.('及时');
        vi.setSystemTime(start + 2_000);
        input.onSpeechDelta?.('迟到');
        return { action: { type: 'SPEECH', seat: 3, ts: Date.now(), text: '迟到' } };
      },
    });
    expect(calls[0]?.decisionWindow).toEqual({
      seq: state.seq,
      startedAt: start + 1_600,
      deadlineAt: start + 2_000,
    });
    expect(calls[0]?.signal?.reason).toMatchObject({ name: 'TimeoutError' });
    expect(deps.output.emit.mock.calls.map(([chunk]) => chunk.text)).toContain('及时');
    expect(deps.output.emit.mock.calls.map(([chunk]) => chunk.text)).not.toContain('迟到');
    expect(record.events).toContainEqual(
      expect.objectContaining({
        type: 'DEGRADED',
        payload: expect.objectContaining({ reason: 'timeout' }),
      }),
    );
  });

  it.each(['NIGHT_SEER', 'NIGHT_WOLVES', 'DAY_SHERIFF_SIGNUP'] as const)(
    '%s 引擎拒绝后保留初次序号和硬截止，换动作只花余量',
    async (phase) => {
      const { deps, state, start } = await table(phase);
      const actor = phase === 'DAY_SHERIFF_SIGNUP' ? 2 : nextActor(state);
      const calls: Input[] = [];
      const running = runGame({
        ...deps,
        hardTimeoutMs: 80,
        async decide(input) {
          if (input.seat !== actor) return scriptedAgent(input);
          calls.push(input);
          if (calls.length === 1) {
            await new Promise((resolve) => setTimeout(resolve, 50));
            return { action: { type: 'SPEECH_SKIP', ts: Date.now(), seat: input.ctx.self.seat } };
          }
          await new Promise((resolve) => setTimeout(resolve, 31));
          return scriptedAgent(input);
        },
      });
      await vi.advanceTimersByTimeAsync(200);
      const { record } = await running;
      expect(calls).toHaveLength(2);
      expect(calls[0]?.decisionWindow).toEqual({
        seq: state.seq,
        startedAt: start,
        deadlineAt: start + 80,
      });
      expect(calls[0]?.engineRetry).not.toBe(true);
      expect(calls[1]?.decisionWindow).toBe(calls[0]?.decisionWindow);
      expect(calls[1]?.engineRetry).toBe(true);
      expect(calls[1]?.feedback).toContain('PHASE_MISMATCH');
      expect(calls[1]?.signal?.reason).toMatchObject({ name: 'TimeoutError' });
      expect(record.events.filter((event) => event.type === 'REJECTED')).toHaveLength(1);
      expect(record.events).toContainEqual(
        expect.objectContaining({
          type: 'DEGRADED',
          ts: start + 80,
          payload: expect.objectContaining({ seat: actor }),
        }),
      );
    },
  );

  it('并发狼票共享原阶段截止。等另一票耗尽预算后不能重新请求被拒的票', async () => {
    const { deps, state, start } = await table('NIGHT_WOLVES');
    await vi.advanceTimersByTimeAsync(800);
    const calls: Input[] = [];
    const running = runGame({
      ...deps,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 925 },
      async decide(input) {
        calls.push(input);
        if (input.feedback !== undefined) return scriptedAgent(input);
        if (input.seat !== nextActor(state)) return new Promise(() => {});
        return {
          action: { type: 'WOLF_VOTE', seat: input.ctx.self.seat, target: 1, ts: Date.now() },
        };
      },
    });
    await vi.advanceTimersByTimeAsync(1_000);
    const { record } = await running;
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.decisionWindow).toEqual({
        seq: state.seq,
        startedAt: start + 800,
        deadlineAt: start + 925,
      });
    }
    const votes = record.events.filter((event) => event.type === 'WOLF_VOTE_CAST');
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({ ts: start + 925, payload: { target: 'abstain' } });
  });

  it.each([1, 2] as const)(
    '玩家坐 %i 号，狼聊开场、补充和准备逐次关联最新投影的版本',
    async (seat) => {
      const { deps, start } = await table('NIGHT_WOLF_CHAT', seat);
      const gate = new TurnGate();
      const key = turnKey('NIGHT_WOLF_CHAT', 1, seat);
      await vi.advanceTimersByTimeAsync(800);
      gate.report(key, 'ready');
      const calls: { input: Input; seq: number; at: number }[] = [];
      let reads = 0;
      await runGame({
        ...deps,
        turnGate: gate,
        wolfAiReady: 'model',
        phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 4_500 },
        input: {
          async read() {
            return ++reads === 1 ? { kind: 'speak', text: '补充意见' } : { kind: 'skip' };
          },
          close() {},
        },
        async decide(input) {
          const record = await deps.registry.getGame(deps.gameId);
          if (!record) throw new Error('对局丢失');
          calls.push({ input, seq: deps.registry.stateOf(record).seq, at: Date.now() });
          vi.setSystemTime(Date.now() + 100);
          return scriptedAgent(input);
        },
      });
      expect(calls).toHaveLength(6);
      expect(calls.filter(({ input }) => input.instruction !== undefined)).toHaveLength(
        seat === 1 ? 2 : 3,
      );
      for (const { input, seq, at } of calls) {
        expect(input.decisionWindow).toEqual({
          seq,
          startedAt: at,
          deadlineAt: start + (seat === 1 ? 800 : 0) + 4_500,
        });
      }
    },
  );

  it('旧合成时间戳仍有决策时间，放宽注入值也不能越过 30 秒', async () => {
    const { deps, state, start } = await table('NIGHT_SEER');
    const record = await deps.registry.getGame(deps.gameId);
    if (!record) throw new Error('对局丢失');
    const events = record.events.map((event) => ({ ...event, ts: 1 }));
    await deps.registry.appendEvents({ ...record, events }, []);
    const calls: Input[] = [];
    await runGame({
      ...deps,
      hardTimeoutMs: 70_000,
      async decide(input) {
        calls.push(input);
        return scriptedAgent(input);
      },
    });
    expect(calls[0]?.decisionWindow).toEqual({
      seq: state.seq,
      startedAt: start,
      deadlineAt: start + 30_000,
    });
  });
});
