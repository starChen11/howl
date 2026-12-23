import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectedContext } from '@shared/project';
import { createLlmAgent } from '@server/ai/agent';
import { TurnGate, turnKey } from '@server/channels/turn';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { decide } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from '../orchestrator-decision-table';
import { chatResponse, CONFIG, CTX } from './client-fixture';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '3000');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

it('C-464 · 连续推进在开场原话交付时到期，只补准备，不落迟到原话或动机', async () => {
  const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
  const turnGate = new TurnGate();
  const key = turnKey('NIGHT_WOLF_CHAT', 1, 1);
  turnGate.report(key, 'ready');
  await turnGate.waitForReady(key);
  vi.setSystemTime(start + 999);
  const end = start + 1000;
  let crossed = false;
  const { record } = await runGame({
    ...deps,
    turnGate,
    wolfAiReady: 'model',
    wolfChatMs: 1000,
    decide: modelAgent(deps.gameId, () => ({
      action: 'chat',
      speech: '先刀五',
      reason: '准备写入',
    })),
    now() {
      if (!crossed && deps.registry.pendingWolfReply(deps.gameId, 1, 1, Date.now)) {
        crossed = true;
        vi.setSystemTime(end);
      }
      return Date.now();
    },
    input: {
      async read() {
        vi.setSystemTime(end);
        return { kind: 'timeout', text: '' };
      },
      close() {},
    },
  });
  expect(crossed).toBe(true);
  expect(callsOf(deps.gameId)).toMatchObject([{ seat: 4, seq: 1 }]);
  expect(
    record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED' || e.type === 'AI_THOUGHT'),
  ).toEqual([]);
  expect(record.events.filter((e) => e.type === 'WOLF_READY_MARKED').map((e) => e.ts)).toEqual([
    end,
    end,
    end,
  ]);
  expect(record.events.at(-1)).toMatchObject({ ts: end, payload: { to: 'NIGHT_WOLVES' } });
});

it.each(['ready', 'chat'] as const)(
  'C-464 · 全 AI 夜聊收尾 %s 到点只自动准备一次',
  async (action) => {
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 2);
    const end = start + 1000;
    let crossed = false;
    const { record } = await runGame({
      ...deps,
      wolfAiReady: 'model',
      wolfChatMs: 1000,
      decide: modelAgent(deps.gameId, ({ ctx, seq }) => {
        if (seq === 1) return { action: 'chat', speech: '先刀五', reason: '开场' };
        if (action === 'chat' && ctx.self.seat === 1)
          return { action, speech: '改刀七', reason: '末刻改口' };
        return { action: 'ready', reason: '末刻准备' };
      }),
      now() {
        if (!crossed && deps.registry.pendingWolfReply(deps.gameId, 3, 1, Date.now)?.final) {
          crossed = true;
          vi.setSystemTime(end);
        }
        return Date.now();
      },
    });
    expect(crossed).toBe(true);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toHaveLength(1);
    expect(record.events.filter((e) => e.type === 'AI_THOUGHT')).toMatchObject([
      { payload: { reason: '开场' } },
    ]);
    expect(record.events.filter((e) => e.type === 'WOLF_READY_MARKED').map((e) => e.ts)).toEqual([
      end,
      end,
      end,
    ]);
    expect(record.events.at(-1)).toMatchObject({ ts: end, payload: { to: 'NIGHT_WOLVES' } });
  },
);

/** 在 SDK 发出请求时检查所有消息，避免只检查新倒计时却漏掉并存的旧时限。 */
function captureTimes(reply?: (request: number) => Response) {
  const times: string[][] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const prompt = messages.map((m) => m.content).join('\n');
    times.push(prompt.match(/(?:本轮狼队)?(?:讨论|投票|重投)(?:剩余|限时)\s*\d+\s*秒/g) ?? []);
    if (reply) return reply(times.length);
    const content = JSON.stringify({ action: 'kill', target: 5, reason: '统一刀口' });
    return chatResponse({ choices: [{ message: { role: 'assistant', content } }] });
  });
  return times;
}

it.each([
  ['确定决策起点', 3, 0],
  ['准备调用决策器', 4, 0],
  ['组装模型请求', 5, 1],
] as const)(
  'C-457 · 狼聊剩 1 毫秒，%s时到期，未实发的请求不记故障',
  async (_stage, tick, attempts) => {
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
    const wolfChatMs = 10_000;
    const end = start + wolfChatMs;
    vi.setSystemTime(end - 1);
    const read = vi.spyOn(deps.input, 'read');
    const answer = vi.fn(
      () => ({ action: 'chat', speech: '建议刀五', reason: '统一刀口' }) as const,
    );
    const decide = vi.fn(modelAgent(deps.gameId, answer));
    let reads = 0;
    const { record } = await runGame({
      ...deps,
      wolfAiReady: 'model',
      wolfChatMs,
      decide,
      now() {
        // 编排器和 SDK 读同一时钟，精确控制截止点落在决策调用前或实发前。
        if (++reads === tick) vi.setSystemTime(end);
        return Date.now();
      },
    });
    expect(decide).toHaveBeenCalledTimes(attempts);
    expect(answer).not.toHaveBeenCalled();
    expect(callsOf(deps.gameId)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    expect(record.events.at(-1)).toMatchObject({
      type: 'PHASE_CHANGED',
      ts: end,
      payload: { to: 'NIGHT_WOLVES' },
    });
    expect(
      record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED' || e.type === 'DEGRADED'),
    ).toEqual([]);
  },
);

it('C-458 · 真人狼操作暂停后恢复，429 重试扣除可操作的时间，后续发言沿用同一倒计时', async () => {
  const { deps } = await table('NIGHT_WOLF_CHAT', 1);
  const turnGate = new TurnGate();
  const key = turnKey('NIGHT_WOLF_CHAT', 1, 1);
  vi.setSystemTime(Date.now() + 5_000);
  turnGate.report(key, 'ready');
  const times = captureTimes((request) => {
    if (request === 1) {
      // 实际过去 2.5 秒，只有前 1.2 秒玩家可操作。重试应剩 66 秒。
      vi.setSystemTime(Date.now() + 1_200);
      turnGate.report(key, 'blocked');
      vi.setSystemTime(Date.now() + 1_300);
      turnGate.report(key, 'ready');
      return chatResponse({}, 429);
    }
    const content = JSON.stringify({ action: 'chat', speech: '建议刀五', reason: '统一刀口' });
    return chatResponse({ choices: [{ message: { role: 'assistant', content } }] });
  });
  const { record } = await runGame({
    ...deps,
    turnGate,
    wolfAiReady: 'model',
    phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 67_000 },
    decide: createLlmAgent({ gameId: deps.gameId, mode: 'slaughter-side' }),
    input: {
      async read() {
        vi.setSystemTime(Date.now() + 30_000);
        return { kind: 'skip' };
      },
      close() {},
    },
  });
  expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  expect(callsOf(deps.gameId).slice(0, 2)).toMatchObject([
    { seat: 4, attempt: 1, failure: 'RATE_LIMITED' },
    { seat: 4, attempt: 2, ok: true },
  ]);
  expect(times).toEqual([67, 66, 66, 36, 36].map((n) => [`本轮狼队讨论剩余 ${n} 秒`]));
});

describe('C-458 · 恢复狼票按本轮实际起点计时', () => {
  it.each([
    ['投票', 3_200, 9],
    ['重投', 0, 12],
    ['重投', 11_863, 1],
  ] as const)('%s已经过 %i 毫秒，三名狼都看到剩余 %i 秒', async (round, elapsed, remaining) => {
    const { deps, play } = await table('NIGHT_WOLVES', 2);
    if (round === '重投') {
      // 首轮已用 7 秒后平票。重投有自己独立的 12 秒。
      vi.setSystemTime(Date.now() + 7_000);
      for (const [seat, target] of [
        [1, 5],
        [4, 6],
        [8, 7],
      ] as const) {
        await play({ type: 'WOLF_VOTE', seat, target, ts: Date.now() });
      }
    }
    vi.setSystemTime(Date.now() + elapsed);
    const times = captureTimes();
    const { record } = await runGame({
      ...deps,
      maxSteps: 3,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 12_000 },
      decide: createLlmAgent({ gameId: deps.gameId, mode: 'slaughter-side' }),
    });
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_SEER');
    expect(record.events.filter((e) => e.type === 'DEGRADED' || e.type === 'REJECTED')).toEqual([]);
    expect(times).toEqual(Array(3).fill([`本轮狼队${round}剩余 ${remaining} 秒`]));
  });
});

describe('C-458 · 只有当前参与讨论和投票的存活狼收到倒计时', () => {
  const wolf: ProjectedContext = {
    ...CTX,
    phase: 'NIGHT',
    self: { ...CTX.self, role: 'wolf' },
    pending: 'wolf-vote',
  };

  it.each([
    ['夜间查验', CTX],
    ['误收狼票待办的预言家', { ...wolf, self: CTX.self }],
    ['已出局的狼', { ...wolf, self: { ...wolf.self, alive: false } }],
    ['狼在白天投票', { ...wolf, phase: 'DAY_VOTE', pending: 'vote' }],
  ] as const)('%s没有狼队时限', async (_name, ctx) => {
    const times = captureTimes();
    await decide(
      { config: CONFIG },
      {
        gameId: 'test',
        mode: 'slaughter-side',
        seq: 1,
        ctx,
        phaseDeadlineAt: Date.now() + 12_000,
      },
    );
    expect(times).toEqual([[]]);
  });

  it('只给模型调用截止点时，不把预算当成狼票剩余时间', async () => {
    const times = captureTimes();
    await decide(
      { config: CONFIG },
      {
        gameId: 'test',
        mode: 'slaughter-side',
        seq: 1,
        ctx: wolf,
        deadlineAt: Date.now() + 30_000,
      },
    );
    expect(times).toEqual([[]]);
  });
});
