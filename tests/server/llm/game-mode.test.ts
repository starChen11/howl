import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { BuildAppOptions } from '@server/app';
import type { GameLoop, GameLoopOptions } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { chatResponse } from './client-fixture';

let app: FastifyInstance;
let loop: GameLoop;

// 用 index 的真实接线与路由。仅关闭端口监听，把循环限制在首夜讨论和三张狼票。
vi.mock(import('@server/app'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    buildApp(options?: BuildAppOptions) {
      if (!options?.loop) throw new Error('生产入口缺少 GameLoop');
      loop = options.loop;
      app = actual.buildApp({ ...options, logger: false });
      vi.spyOn(app, 'listen').mockImplementation(() => undefined);
      return app;
    },
  };
});
vi.mock(import('@server/game-loop'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    GameLoop: class extends actual.GameLoop {
      constructor(options: GameLoopOptions) {
        super({ ...options, maxSteps: 4 });
      }
    },
  };
});

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('LLM_TIMEOUT_MS', '30000');
  await import('@server/index');
});

afterAll(async () => {
  await app.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetUsage();
});

it.each([
  ['slaughter-side', '狼人阵营获胜的条件是神职全部出局，或村民全部出局。', 100, 20],
  ['slaughter-all', '狼人阵营获胜的条件是所有好人全部出局。', 67, 12],
] as const)(
  'AC-21 / C-458 · %s 首发、重试和狼票使用本局胜利条件与阶段剩余秒数',
  async (mode, rule, chat, vote) => {
    vi.stubEnv('HOWL_WOLF_CHAT_MS', chat === 100 ? undefined : String(chat * 1000));
    vi.stubEnv('HOWL_WOLF_VOTE_MS', vote === 20 ? undefined : String(vote * 1000));
    const wolfRules: string[][] = [];
    const chatTimes: string[][] = [];
    const voteTimes: string[][] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body)) as {
        messages: { role: string; content: string }[];
      };
      wolfRules.push(
        messages
          .filter((m) => m.role === 'system')
          .flatMap((m) => m.content.split('\n'))
          .filter((line) => line.includes('狼人阵营获胜的条件')),
      );
      const prompt = messages.map((m) => m.content).join('\n');
      const voting = prompt.includes('当前需要你做出：wolf-vote 决策');
      const times = prompt.match(/(?:本轮狼队)?(?:讨论|投票|重投)(?:剩余|限时)\s*\d+\s*秒/g) ?? [];
      if (voting) voteTimes.push(times);
      else chatTimes.push(times);
      if (wolfRules.length === 1) {
        // 同一轮内 429 花掉 2.2 秒。重试按阶段剩余时间向上取整，不能重置或套用 30 秒调用上限。
        vi.setSystemTime(Date.now() + 2_200);
        return chatResponse({}, 429);
      }
      const content = JSON.stringify(
        voting
          ? { action: 'kill', target: 9, reason: '统一刀口' }
          : { action: 'chat', speech: '今晚刀九号。', reason: '统一刀口' },
      );
      return chatResponse({ choices: [{ message: { role: 'assistant', content } }] });
    });

    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { aiMode: 'model', mode, seed: 20_261_117, playerSeat: 4 },
    });
    expect(created.statusCode).toBe(201);
    const { gameId } = created.json<{ gameId: string }>();
    const started = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/play`,
      headers: { cookie: String(created.headers['set-cookie']).split(';')[0] },
    });
    expect(started.statusCode).toBe(202);
    await vi.waitFor(() => expect(loop.isRunning(gameId)).toBe(false));
    const calls = callsOf(gameId);
    expect(calls.slice(0, 2)).toMatchObject([
      { attempt: 1, failure: 'RATE_LIMITED' },
      { attempt: 2, ok: true, seat: calls[0]?.seat, seq: calls[0]?.seq },
    ]);
    const speakers = new Set(calls.slice(0, chatTimes.length).map((call) => call.seat));
    expect(speakers.size).toBe(3);
    expect(new Set(calls.slice(chatTimes.length).map((call) => call.seat))).toEqual(speakers);
    expect(wolfRules).toHaveLength(calls.length);
    for (const rules of wolfRules) expect(rules).toEqual([rule]);
    expect.soft(chatTimes[0]).toEqual([`本轮狼队讨论剩余 ${chat} 秒`]);
    for (const times of chatTimes.slice(1)) {
      expect.soft(times).toEqual([`本轮狼队讨论剩余 ${chat - 2} 秒`]);
    }
    expect(voteTimes).toEqual(Array(3).fill([`本轮狼队投票剩余 ${vote} 秒`]));
  },
);
