import { table, modelAgent } from '../orchestrator-decision-table';
import { runGame } from '@server/orchestrator';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { TurnGate, turnKey } from '@server/channels/turn';
import { project } from '@server/project';
import { committedMessages } from '@server/stream/committed';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectedContext } from '@shared/project';
import { createLlmAgent, scriptedAgent, type Decider } from '@server/ai/agent';
import { decideInWindow } from '@server/ai/orchestrator-deadline';
import { decide, type DecideInput, type WolfChatContext } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage, usageDetailsOf, usageOf } from '@server/llm/usage';
import { runSelfplay } from '@server/selfplay/runner';

const ctx: ProjectedContext = {
  self: { seat: 3, role: 'villager', alive: true, personaId: null },
  day: 1,
  phase: 'DAY_VOTE',
  pending: 'vote',
  aliveSeats: [1, 2, 3],
  deadSeats: [],
  publicEvents: [],
  privateEvents: [],
  legalTargets: [1, 2, 'abstain'],
  knowledge: {
    teammates: [],
    checks: [],
    potions: { heal: 'used', poison: 'used' },
    canShoot: false,
    knownKillTarget: null,
  },
};
const start = 1_800_000_000_000;
const turn = {
  seat: 3,
  ctx,
  phase: 'DAY_VOTE',
  decisionWindow: { seq: 91, startedAt: start, deadlineAt: start + 5000 },
};

function agentForResponses(answer: (index: number) => number | Response | Promise<number>) {
  const requests: DecideInput[] = [];
  let sent = 0;
  const agent = createLlmAgent({
    gameId: 'g',
    mode: 'slaughter-side',
    // 旧入口逐次取值会把改选登记成下一轮。
    seq: () => 200 + sent,
    decideFn: (deps, input) => {
      requests.push(input);
      return decide(
        {
          ...deps,
          fetchImpl: async () => {
            const target = await answer(++sent);
            if (target instanceof Response) return target;
            const content = JSON.stringify({ action: 'vote', target, reason: '测试判断' });
            return Response.json({
              choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 5 },
            });
          },
        },
        input,
      );
    },
  });
  return { agent, requests, sent: () => sent };
}

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start + 100);
  resetUsage();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

describe('RFC-006 AC-5/6/12 · 同一轮只交一个动作', () => {
  it('非法目标改选和引擎拒绝重新选择都沿用首次序号与剩余时间', async () => {
    const { agent, requests, sent } = agentForResponses((i) => {
      vi.setSystemTime(start + 100 + i * 500);
      return [9, 1, 2][i - 1] ?? 1;
    });
    expect((await agent(turn)).action).toMatchObject({ type: 'VOTE', target: 1 });
    const retry = { ...turn, engineRetry: true, feedback: '目标已失效' };
    expect((await agent(retry)).action).toMatchObject({ type: 'VOTE', target: 2 });
    expect(requests.map((r) => [r.seq, r.selection, r.deadlineAt])).toEqual(
      [1, 2, 3].map((i) => [91, i, start + 4000]),
    );
    expect(requests[1]?.feedback).toBeTruthy();
    expect(requests[2]?.feedback).toBe('目标已失效');
    expect((await agent(retry)).action).toBeUndefined();
    expect(sent()).toBe(3);
    expect(usageOf('g').calls).toBe(3);
  });

  it('并发重复不能取消首个请求，已交付后重复不再发，新一轮仍可正常请求', async () => {
    const { agent, sent } = agentForResponses(() => 1);
    const [first, repeat] = await Promise.all([agent(turn), agent(turn)]);
    expect(first.action).toMatchObject({ type: 'VOTE', target: 1 });
    expect(repeat.action).toBeUndefined();
    expect((await agent(turn)).action).toBeUndefined();
    expect(sent()).toBe(1);
    const next = { ...turn, decisionWindow: { ...turn.decisionWindow, seq: 92 } };
    expect((await agent(next)).action?.type).toBe('VOTE');
    expect((await agent(turn)).action).toBeUndefined();
    expect(sent()).toBe(2);
    expect(usageOf('g').calls).toBe(2);
  });

  it('一次限流、一次格式合法但目标无效、改选成功，三条明细都能对回原始请求', async () => {
    const { agent, sent } = agentForResponses((i) => {
      if (i === 1)
        return Response.json(
          { error: { message: '限流正文' }, usage: { completion_tokens: 0 } },
          { status: 429 },
        );
      return i === 2 ? 9 : 1;
    });
    expect((await agent(turn)).action).toMatchObject({ type: 'VOTE', target: 1 });
    const calls = callsOf('g');
    expect(sent()).toBe(3);
    expect(calls.map((m) => [m.seq, m.seat, m.selection, m.attempt, m.ok, m.failure])).toEqual([
      [91, 3, 1, 1, false, 'RATE_LIMITED'],
      [91, 3, 1, 2, true, undefined],
      [91, 3, 2, 1, true, undefined],
    ]);
    expect(JSON.stringify(calls)).not.toMatch(/测试判断|限流正文|local-test/);
    expect(usageDetailsOf('g')).toEqual({
      calls: 3,
      inputTokens: 10,
      outputTokens: 0,
      cachedTokens: 0,
      missing: { inputTokens: 1, outputTokens: 2, cachedTokens: 3 },
    });
  });

  it('启动前已取消或到期都不发，预取结果被拒后没有新的时间', async () => {
    const { agent, sent } = agentForResponses(() => 1);
    const controller = new AbortController();
    controller.abort();
    expect((await agent({ ...turn, signal: controller.signal })).action).toBeUndefined();
    expect(sent()).toBe(0);
    expect((await agent(turn)).action?.type).toBe('VOTE');
    vi.setSystemTime(start + 4000);
    const retry = await agent({ ...turn, engineRetry: true, feedback: '不合法' });
    expect(retry.action).toBeUndefined();
    expect(retry.degraded).toBe(true);
    vi.setSystemTime(start + 5000);
    const expired = await agent({ ...turn, decisionWindow: { ...turn.decisionWindow, seq: 98 } });
    expect(expired.action).toBeUndefined();
    expect(sent()).toBe(1);
    expect(usageOf('g').calls).toBe(1);
  });

  it.each([
    [60000, 55000, 30000],
    [60000, 1000, 1000],
    [500, 3000, 500],
  ])('配置 %i、阶段 %i，连同硬上限取最早 %i', async (config, phase, limit) => {
    vi.stubEnv('LLM_TIMEOUT_MS', String(config));
    const { agent, requests } = agentForResponses(() => 1);
    await agent({ ...turn, decisionWindow: { ...turn.decisionWindow, deadlineAt: start + phase } });
    expect(requests[0]?.deadlineAt).toBe(start + limit);
  });

  it('换轮取消同席位的旧请求，迟到结果不能再交付', async () => {
    let release!: () => void;
    const block = new Promise<void>((resolve) => {
      release = resolve;
    });
    let received!: () => void;
    const started = new Promise<void>((resolve) => {
      received = resolve;
    });
    const { agent, sent, requests } = agentForResponses(async (i) => {
      if (i === 1) {
        received();
        await block;
      }
      return i;
    });
    const first = agent(turn);
    await started;
    const next = await agent({ ...turn, decisionWindow: { ...turn.decisionWindow, seq: 92 } });
    release();
    expect((await first).action).toBeUndefined();
    expect(next.action).toMatchObject({ type: 'VOTE', target: 2 });
    expect(requests[0]?.signal?.aborted).toBe(true);
    expect(sent()).toBe(2);
    expect(callsOf('g')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ seq: 91, ok: false, failure: 'ABORTED' }),
        expect.objectContaining({ seq: 92, ok: true }),
      ]),
    );
  });

  it('C-480 · 映射拒绝后再取消或在截止点超时，均保留 mappingRejected 且区分未发与 408', async () => {
    const controller = new AbortController();
    const { agent } = agentForResponses((i) => {
      if (i === 1) return 9;
      controller.abort();
      return 1;
    });
    const cancelled = await agent({ ...turn, signal: controller.signal });
    expect(cancelled).toMatchObject({ action: undefined, cancelled: true, mappingRejected: true });

    // 狼聊未发请求即到期 → 返回空动作且不标故障；已发后 408 → timedOut + degraded。
    const wolfChatUnsent: WolfChatContext = { requireOpinion: true, remainingMs: () => 0 };
    const { agent: unsentAgent, sent: unsentCount } = agentForResponses(() => 1);
    vi.setSystemTime(start + 4000);
    const unsentRes = await unsentAgent({
      ...turn,
      phase: 'NIGHT_WOLF_CHAT',
      wolfChat: wolfChatUnsent,
    });
    expect(unsentRes).toEqual({ action: undefined });
    expect(unsentCount()).toBe(0);
    expect(wolfChatUnsent.sent).toBe(false);

    vi.setSystemTime(start + 100);
    const wolfChat408: WolfChatContext = { requireOpinion: true, remainingMs: () => 10_000 };
    const { agent: agent408 } = agentForResponses(() => new Response('', { status: 408 }));
    const res408 = await agent408({ ...turn, phase: 'NIGHT_WOLF_CHAT', wolfChat: wolfChat408 });
    expect(res408).toMatchObject({ action: undefined, degraded: true, timedOut: true });
    expect(wolfChat408.sent).toBe(true);

    // decideInWindow 在第二次选动作超时/临界到达时也保留 mappingRejected。
    vi.setSystemTime(start + 100);
    const { agent: boundaryAgent } = agentForResponses((i) => {
      if (i === 1) return 9;
      vi.setSystemTime(start + 4000);
      return 1;
    });
    const windowDeps = { decide: boundaryAgent } as never;
    const timedOut = await decideInWindow(windowDeps, turn.decisionWindow, turn);
    expect(timedOut).toMatchObject({ action: undefined, timedOut: true, mappingRejected: true });
  });
});

it('自动对局每局共用一个决策器，贯穿普通、并发、狼聊、发言和取消信号', async () => {
  vi.useRealTimers();
  const agents: string[] = [];
  const inputs: Parameters<Decider>[0][] = [];
  const results = await runSelfplay({
    games: 2,
    seed: 20_261_117,
    decide: ({ gameId }) => {
      agents.push(gameId);
      return async (input) => {
        inputs.push(input);
        return scriptedAgent(input);
      };
    },
  });
  expect(results.every((game) => game.ok)).toBe(true);
  expect(agents).toHaveLength(2);
  expect(new Set(agents).size).toBe(2);
  expect(inputs.some((i) => i.phase === 'NIGHT_WOLF_CHAT')).toBe(true);
  expect(inputs.some((i) => i.phase === 'DAY_SHERIFF_SIGNUP')).toBe(true);
  expect(inputs.some((i) => i.onSpeechDelta !== undefined)).toBe(true);
  for (const input of inputs) {
    expect(input.decisionWindow?.seq).toBeGreaterThan(0);
    expect(input.signal?.aborted).toBe(true);
  }
});

describe('同一决定写入前重进，保留原请求和拒绝记录', () => {
  type TableDeps = Awaited<ReturnType<typeof table>>['deps'];
  function interrupt(deps: TableDeps, seat: number) {
    const original = deps.registry.submit.bind(deps.registry);
    const spy = vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
      const action = args[2];
      if (!('seat' in action) || action.seat !== seat) return original(...args);
      spy.mockRestore();
      throw new Error('提交前中断');
    });
  }

  it.each([3999, 4000, 4001])(
    '2 号重选后 %i 毫秒重进，重复读取过期结果仍保留拒绝标志',
    async (ms) => {
      vi.useRealTimers();
      vi.useFakeTimers();
      const { deps } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
      interrupt(deps, 2);
      const run = () =>
        runGame({
          ...deps,
          decide: modelAgent(deps.gameId, ({ selection }) =>
            selection === 1
              ? { action: 'kill', target: 3, reason: '错误动作' }
              : { action: 'speak', speech: '我申请上警', reason: '竞选' },
          ),
        });
      await expect(run()).rejects.toThrow('提交前中断');
      await vi.advanceTimersByTimeAsync(ms);
      const { record } = await run();
      const row = decisionOutcomeReport(deps.gameId, record).find((e) => e.seat === 2);
      expect(callsOf(deps.gameId)).toHaveLength(2);
      expect(row?.status).toBe(ms < 4000 ? 'adopted' : 'degraded');
      expect(row?.flags).toContain('mapping-rejected');
      if (ms >= 4000) expect(row?.reason).toBe('timeout');
    },
  );

  it.each([
    [10000, 3999],
    [10000, 4000],
    [10000, 4001],
    [1000, 1000],
  ])('狼聊总时长 %i 毫秒，写入前中断后第 %i 毫秒重进', async (wolfChatMs, ms) => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
    const turnGate = new TurnGate();
    turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, 1), 'ready');
    interrupt(deps, 4);
    const run = () =>
      runGame({
        ...deps,
        turnGate,
        wolfAiReady: 'model',
        wolfChatMs,
        decide: modelAgent(deps.gameId, () => ({
          action: 'chat',
          speech: '先刀五',
          reason: '本地意见',
        })),
        input: {
          async read() {
            vi.setSystemTime(start + wolfChatMs);
            return { kind: 'timeout', text: '' };
          },
          close() {},
        },
      });
    await expect(run()).rejects.toThrow('提交前中断');
    await vi.advanceTimersByTimeAsync(ms);
    const { record } = await run();
    const timely = ms < Math.min(wolfChatMs, 4000);
    const state = deps.registry.stateOf(record);
    expect(callsOf(deps.gameId).filter((c) => c.seat === 4)).toHaveLength(1);
    const fault = record.events.filter((e) => e.type === 'DEGRADED');
    expect.soft(fault).toHaveLength(timely ? 0 : 1);
    const row = decisionOutcomeReport(deps.gameId, record).find((e) => e.seat === 4);
    expect.soft(row?.status).toBe(timely ? 'adopted' : 'degraded');
    if (timely) return;
    expect.soft(row?.reason).toBe('timeout');
    const visible = committedMessages(record, state).filter((m) => m.type === 'degraded');
    expect.soft(visible).toMatchObject([{ seat: 4, reason: 'timeout' }]);
    const view = project({ state, events: record.events, observer: 1, pending: null });
    const notes = fallbackNotices(view, buildEventTimes(view), null);
    expect.soft(notes[0]?.detail).toMatch(/^第 1 夜 · .*等待超时/);
    const replay = buildReplaySnapshot(state, record.events, {
      gameId: deps.gameId,
      seed: 3,
      finishedAt: 1,
    });
    expect.soft(replay.degraded).toEqual(fault.map((e) => e.seq));
    expect(state.phase).toBe('NIGHT_WOLVES');
  });
});
