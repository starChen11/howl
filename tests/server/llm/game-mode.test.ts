import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { BuildAppOptions } from '@server/app';
import type { GameLoop, GameLoopOptions } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { chatResponse } from './client-fixture';

let app: FastifyInstance;
let loop: GameLoop;

// 用 index 的真实接线与路由。仅关闭端口监听，把循环限制在首夜狼聊。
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
        super({ ...options, maxSteps: 1 });
      }
    },
  };
});

beforeAll(async () => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('LLM_TIMEOUT_MS', '30000');
  await import('@server/index');
});

afterAll(async () => {
  await app.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetUsage();
});

it.each([
  ['slaughter-side', '狼人阵营获胜的条件是神职全部出局，或村民全部出局。'],
  ['slaughter-all', '狼人阵营获胜的条件是所有好人全部出局。'],
])('AC-21 · %s 建局后首发、重试和后续席位都只收到本局的胜利条件', async (mode, rule) => {
  const wolfRules: string[][] = [];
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
    if (wolfRules.length === 1) return chatResponse({}, 429);
    const content = JSON.stringify({ action: 'chat', speech: '今晚刀九号。', reason: '统一刀口' });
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
  expect(new Set(calls.map((call) => call.seat)).size).toBe(3);
  expect(wolfRules).toHaveLength(calls.length);
  for (const rules of wolfRules) expect(rules).toEqual([rule]);
});
