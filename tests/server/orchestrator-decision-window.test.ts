import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedAgent } from '@server/ai/agent';
import { TurnGate, turnKey } from '@server/channels/turn';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { nextActor, runGame } from '@server/orchestrator';
import { modelAgent, table, type Input } from './orchestrator-decision-table';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('C-461 · 中断前后沿用这一席的原决定', () => {
  beforeEach(() => {
    vi.stubEnv(API_KEY_ENV, 'local-test');
    vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetUsage();
  });

  it.each([
    ['首次提交前', 1, false],
    ['拒绝写入后', 1, true],
    ['改选提交前', 2, false],
    ['再次拒绝后', 2, true],
  ] as const)('%s中断，只有一次改选且不借用被拒动机', async (_, index, after) => {
    const { deps, state, start } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const submit = deps.registry.submit.bind(deps.registry);
    const stop = new Error('提交中断');
    let attempts = 0;
    vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
      const interrupt = ++attempts === index;
      if (interrupt && !after) throw stop;
      const result = await submit(...args);
      if (interrupt) throw stop;
      return result;
    });
    const requests: number[][] = [];
    const twice = index === 2 && after;
    const run = () =>
      runGame({
        ...deps,
        decide: modelAgent(deps.gameId, ({ seq, deadlineAt, selection }) => {
          requests.push([seq, selection ?? 0, deadlineAt ?? 0]);
          return requests.length === 1 || twice
            ? { action: 'expose', reason: '不应采用' }
            : { action: 'speak', speech: '听三号', reason: '改选' };
        }),
      });
    await expect(run()).rejects.toBe(stop);
    await vi.advanceTimersByTimeAsync(300);
    vi.stubEnv('LLM_TIMEOUT_MS', '30000');
    const { record } = await run();
    expect(requests).toEqual([1, 2].map((n) => [state.seq, n, start + 4000]));
    const events = record.events.slice(state.seq);
    expect(events.filter((e) => e.type === 'REJECTED')).toHaveLength(twice ? 2 : 1);
    expect(events.filter((e) => e.type === 'DEGRADED')).toHaveLength(twice ? 1 : 0);
    expect(events.filter((e) => e.type === 'AI_THOUGHT')).toMatchObject(
      twice ? [] : [{ visibleTo: 'self:2', payload: { reason: '改选' } }],
    );
    expect(events.filter((e) => e.type === 'SHERIFF_SPEECH')).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('不应采用');
  });

  it('查验已写入再中断，恢复只请求下一位女巫', async () => {
    const { deps, state } = await table('NIGHT_SEER');
    const submit = deps.registry.submit.bind(deps.registry);
    vi.spyOn(deps.registry, 'submit').mockImplementationOnce(async (...args) => {
      await submit(...args);
      throw new Error('已落盘');
    });
    const run = () =>
      runGame({
        ...deps,
        decide: modelAgent(deps.gameId, ({ ctx }) =>
          ctx.pending === 'check'
            ? { action: 'check', target: 1, reason: '查一号' }
            : { action: 'none', reason: '不用药' },
        ),
      });
    await expect(run()).rejects.toThrow('已落盘');
    const { record } = await run();
    expect(record.events.filter((e) => e.type === 'SEER_CHECKED')).toHaveLength(1);
    expect(callsOf(deps.gameId)).toMatchObject([{ seq: state.seq }, { seq: expect.any(Number) }]);
    expect(callsOf(deps.gameId)[1]?.seq).toBeGreaterThan(state.seq);
  });
});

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
    expect.soft(calls[0]?.decisionWindow).toEqual({
      seq: state.seq,
      startedAt: start + 776,
      deadlineAt: start + 913,
      phaseDeadlineAt: start + 913,
    });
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

  it.each([
    ['DAY_SHERIFF_SIGNUP', 'SHERIFF_SIGNUP', { seat: 2, run: false }],
    ['DAY_SHERIFF_WITHDRAW', 'SHERIFF_WITHDRAWN', { seat: 2, withdraw: false }],
  ] as const)('%s 连续被拒只重选一次，合法默认表态后继续推进', async (phase, type, payload) => {
    const { deps } = await table(phase);
    const calls: Input[] = [];
    const { record } = await runGame({
      ...deps,
      maxSteps: 2,
      async decide(input) {
        if (input.phase !== phase || input.seat !== 2) return scriptedAgent(input);
        calls.push(input);
        return {
          action: { type: 'SPEECH_SKIP', seat: 2, ts: Date.now() },
          thought: { reason: '非法动机不能进入复盘' },
        };
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.decisionWindow).toBe(calls[0]?.decisionWindow);
    expect(calls[1]?.engineRetry).toBe(true);
    expect(calls[1]?.feedback).toContain('PHASE_MISMATCH');
    expect(record.events.filter((event) => event.type === 'REJECTED')).toHaveLength(2);
    const actions = record.events.filter(
      (event) => event.type === type && (event.payload as { seat: number }).seat === 2,
    );
    expect(actions.map((event) => event.payload)).toEqual([payload]);
    const faults = record.events.filter((event) => event.type === 'DEGRADED');
    expect(faults).toHaveLength(1);
    expect(faults[0]?.payload).toMatchObject({ seat: 2, phase });
    expect(faults[0]?.payload).not.toHaveProperty('fallbackText');
    expect(record.events.some((event) => event.type === 'AI_THOUGHT')).toBe(false);
    expect(deps.registry.stateOf(record).phase).not.toBe(phase);
  });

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
      phaseDeadlineAt: start + 2_000,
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
        phaseDeadlineAt: start + (phase === 'NIGHT_WOLVES' ? 20_000 : 120_000),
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
        phaseDeadlineAt: start + 925,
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
          phaseDeadlineAt: start + (seat === 1 ? 800 : 0) + 4_500,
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
      phaseDeadlineAt: start + 120_000,
    });
  });
});
