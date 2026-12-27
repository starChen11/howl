import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReplaySnapshot } from '@shared/replay';
import { buildApp } from '@server/app';
import { usageOf } from '@server/llm/usage';
import type { GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

/**
 * RFC-023 AC7 / AC8：路由层只读快照，且非终局 / 非本会话 / 非法 body / 模型失败都有错误响应。
 */

const baseSnapshot = {
  gameId: 'placeholder',
  seed: 1,
  finishedAt: 0,
  result: 'good',
  winCondition: 'all-wolves-dead',
  timeline: [{ seq: 1, day: 1, phase: 'DAY_VOTE', text: '1 号投 2 号' }],
  seats: [
    {
      seat: 1,
      role: 'villager',
      roleLabel: '村民',
      personaId: null,
      personaLabel: null,
      alive: true,
    },
    { seat: 2, role: 'wolf', roleLabel: '狼人', personaId: null, personaLabel: null, alive: false },
  ],
  thoughts: [],
  degraded: [],
} as unknown as ReplaySnapshot;

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  vi.stubGlobal('fetch', ORIGINAL_FETCH);
  vi.unstubAllEnvs();
});

function cookieOf(response: {
  headers: Record<string, string | string[] | number | undefined>;
}): string {
  const raw = response.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] ?? '';
}

async function harness() {
  const store = new InMemoryMetaStore();
  const app = buildApp({ store });
  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { mode: 'slaughter-side', seed: 1, playerSeat: 1, aiMode: 'scripted' },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<{ gameId: string }>();
  return { app, store, gameId, cookie: cookieOf(created) };
}

async function finish(store: InMemoryMetaStore, gameId: string): Promise<GameRecord> {
  const record = await store.get<GameRecord>(`game:${gameId}`);
  if (record === undefined) throw new Error('记录丢失');
  const finished: GameRecord = {
    ...record,
    status: 'finished',
    snapshot: { ...baseSnapshot, gameId },
  };
  await store.set(`game:${gameId}`, finished);
  return finished;
}

const validQuestions = { kind: 'questions', seat: 1, history: [] };

function chatResponse(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
    }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

describe('RFC-023 AC8 · 路由错误分支', () => {
  it('未结束的对局返回 409', async () => {
    const { app, gameId, cookie } = await harness();
    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/postmortem`,
      headers: { cookie },
      payload: validQuestions,
    });
    expect(response.statusCode).toBe(409);
  });

  it('不存在或属于别的会话的对局统一返回 404', async () => {
    const { app, gameId, cookie } = await harness();
    const other = await app.inject({ method: 'GET', url: '/api/session' });
    const otherCookie = cookieOf(other);

    const foreign = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/postmortem`,
      headers: { cookie: otherCookie },
      payload: validQuestions,
    });
    expect(foreign.statusCode).toBe(404);

    const missing = await app.inject({
      method: 'POST',
      url: '/api/games/00000000-0000-0000-0000-000000000000/postmortem',
      headers: { cookie },
      payload: validQuestions,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('非法 body 返回 400', async () => {
    const { app, store, gameId, cookie } = await harness();
    await finish(store, gameId);
    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/postmortem`,
      headers: { cookie },
      payload: { kind: 'questions', seat: 99, history: [] },
    });
    expect(response.statusCode).toBe(400);
  });

  it('模型失败返回脱敏 503', async () => {
    const { app, store, gameId, cookie } = await harness();
    await finish(store, gameId);
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ error: { message: 'SECRET-BODY-DO-NOT-LEAK' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
    );

    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/postmortem`,
      headers: { cookie },
      payload: validQuestions,
    });
    expect(response.statusCode).toBe(503);
    const body = response.json<{ error: string; message: string }>();
    expect(body.error).toBe('POSTMORTEM_UNAVAILABLE');
    expect(response.body).not.toContain('SECRET-BODY-DO-NOT-LEAK');
  });
});

describe('RFC-023 AC7 · 赛后请求不改变原对局记录', () => {
  it('成功调用后 events / snapshot / result 与调用前深度相等', async () => {
    const { app, store, gameId, cookie } = await harness();
    const before = await finish(store, gameId);
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
    vi.stubGlobal('fetch', (async () =>
      chatResponse('[{"target":2,"question":"你为什么投我？"}]')) as unknown as typeof fetch);

    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/postmortem`,
      headers: { cookie },
      payload: validQuestions,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      kind: 'questions',
      questions: [{ target: 2, question: '你为什么投我？' }],
    });

    // 生产路径的 completeText 默认写 usageMetaLog：至少记录一次调用。
    expect(usageOf(gameId).calls).toBe(1);

    const after = await store.get<GameRecord>(`game:${gameId}`);
    expect(after).toBeDefined();
    expect(after?.events).toEqual(before.events);
    expect(after?.snapshot).toEqual(before.snapshot);
    expect((after?.snapshot as ReplaySnapshot).result).toBe('good');
    expect(after).toEqual(before);
  });
});

describe('RFC-023 AC10 · HTTP 入口与复盘使用同局的证据', () => {
  it('串局快照拒绝发给模型', async () => {
    const { app, gameId, cookie, store } = await harness();
    try {
      const record = await finish(store, gameId);
      await store.set('game:' + gameId, {
        ...record,
        snapshot: { ...baseSnapshot, gameId: 'different' },
      });
      vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
      const fetcher = vi.fn(async () => chatResponse('[]'));
      vi.stubGlobal('fetch', fetcher);
      const response = await app.inject({
        method: 'POST',
        url: '/api/games/' + gameId + '/postmortem',
        headers: { cookie },
        payload: validQuestions,
      });
      expect(response.statusCode).toBe(409);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('原事件仍在时按事件还原首夜，不能沿用被改写的归档', async () => {
    const { app, gameId, cookie, store } = await harness();
    try {
      const record = await finish(store, gameId);
      const seq = record.events.at(-1)?.seq;
      if (seq === undefined) throw new Error('没有开局事件');
      const events = [
        ...record.events,
        {
          gameId,
          seq: seq + 1,
          ts: 1,
          visibleTo: 'server',
          type: 'PHASE_CHANGED',
          payload: { to: 'NIGHT_SEER' },
        },
        {
          gameId,
          seq: seq + 2,
          ts: 2,
          visibleTo: 'server',
          type: 'SEER_CHECKED',
          payload: { seat: 1, target: 2, result: 'wolf' },
        },
        {
          gameId,
          seq: seq + 3,
          ts: 3,
          visibleTo: 'public',
          type: 'GAME_ENDED',
          payload: { winner: 'good', condition: 'all-wolves-dead' },
        },
      ];
      const updated = {
        ...record,
        events,
        snapshot: {
          ...baseSnapshot,
          gameId,
          timeline: [
            {
              seq: 1,
              day: 1,
              phase: 'DAY_SPEECH',
              speechSource: 'speaker',
              text: '2 号发言：错档台词',
              evidence: { kind: 'speech', seat: 2, text: '错档台词' },
            },
          ],
        },
      };
      await store.set('game:' + gameId, structuredClone(updated));
      vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
      const inputs: string[] = [];
      vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
        inputs.push(String(init.body));
        return chatResponse('[]');
      });
      const response = await app.inject({
        method: 'POST',
        url: '/api/games/' + gameId + '/postmortem',
        headers: { cookie },
        payload: validQuestions,
      });
      expect(response.statusCode).toBe(200);
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toContain('查验 2 号：狼人');
      expect(inputs[0]).not.toContain('错档台词');
      expect(await store.get('game:' + gameId)).toEqual(updated);
    } finally {
      await app.close();
    }
  });
});
