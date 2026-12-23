import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLlmAgent } from '@server/ai/agent';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { decide } from '@server/llm/client';
import { completeText } from '@server/llm/complete-text';
import { API_KEY_ENV, loadLlmConfig } from '@server/llm/config';
import { callsOf, resetUsage, usageMetaLog, usageOf } from '@server/llm/usage';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

function answer(content: string) {
  return Response.json({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 11, completion_tokens: 7 },
  });
}

type StopAt = 'chat' | 'wolf-vote' | 'check' | 'done';

/** 只在 SDK 发出请求时计次。首聊模拟不理会取消、稍后才返回的传输层。 */
function localModel(gameId: string, stopAt: StopAt) {
  const sent: number[] = [];
  const paused: { seat: number; finish: (status: number) => void }[] = [];
  const aborted: number[] = [];
  const agent = createLlmAgent({
    gameId,
    mode: 'slaughter-side',
    decideFn: (deps, input) =>
      decide(
        {
          ...deps,
          async fetchImpl(_, init) {
            const {
              pending,
              self: { seat },
            } = input.ctx;
            sent.push(seat);
            const decision =
              pending === 'chat'
                ? { action: 'chat', speech: '先刀五', reason: '首夜意见' }
                : { action: pending === 'check' ? 'check' : 'kill', target: 5, reason: '首夜决定' };
            const ok = () => answer(JSON.stringify(decision));
            if (pending !== stopAt || paused.length >= (stopAt === 'wolf-vote' ? 3 : 1))
              return ok();
            return new Promise<Response>((resolve, reject) => {
              paused.push({
                seat,
                finish: (status) => resolve(status === 200 ? ok() : Response.json({}, { status })),
              });
              init?.signal?.addEventListener(
                'abort',
                () => {
                  aborted.push(seat);
                  if (pending !== 'chat') reject(init.signal?.reason);
                },
                { once: true },
              );
            });
          },
        },
        input,
      ),
  });
  return { agent, sent, paused, aborted };
}

function games(stopAt: StopAt) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const requests = new Map<string, ReturnType<typeof localModel>>();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const loop = new GameLoop({
    registry,
    channels,
    maxSteps: stopAt === 'check' ? 5 : 4,
    makeDecider(gameId) {
      const model = localModel(gameId, stopAt);
      requests.set(gameId, model);
      return model.agent;
    },
  });
  function modelOf(gameId: string) {
    const model = requests.get(gameId);
    if (!model) throw new Error('对局未启动模型');
    return model;
  }
  return { store, registry, bus, channels, modelOf, errors, loop };
}

describe('C-463 · 对局释放时终止在途调用与旧循环', () => {
  it.each([
    { stopAt: 'chat', status: 500, seats: [2] },
    { stopAt: 'chat', status: 200, seats: [2] },
    { stopAt: 'wolf-vote', status: 200, seats: [2, 3, 8] },
    { stopAt: 'done', status: 200, seats: [] },
  ] as const)(
    '同会话 25 局，前五局在 $stopAt 释放，迟到 $status 不重试也不回写',
    async ({ stopAt, status, seats }) => {
      const { store, registry, bus, channels, loop, modelOf, errors } = games(stopAt);
      const app = buildApp({ store, bus, channels, loop, logger: false });
      const headers: { cookie?: string } = {};
      const old: { id: string; total: ReturnType<typeof usageOf> }[] = [];
      const get = (id: string) => app.inject({ method: 'GET', url: `/api/games/${id}`, headers });
      try {
        for (let index = 0; index < 25; index++) {
          const created = await app.inject({
            method: 'POST',
            url: '/api/games',
            headers,
            payload: { seed: 20_261_117, mode: 'slaughter-side', aiMode: 'model', playerSeat: 1 },
          });
          expect(created.statusCode).toBe(201);
          if (!index) headers.cookie = String(created.headers['set-cookie']).split(';')[0] ?? '';
          const { gameId } = created.json<{ gameId: string }>();
          if (index < 5) {
            const started = await app.inject({
              method: 'POST',
              url: `/api/games/${gameId}/play`,
              headers,
            });
            expect(started.statusCode).toBe(202);
            await vi.advanceTimersByTimeAsync(0);
            const { sent, paused, aborted } = modelOf(gameId);
            const total = usageOf(gameId);
            old.push({ id: gameId, total });
            expect(paused.map((call) => call.seat).sort()).toEqual(seats);
            expect(aborted).toEqual([]);
            expect(loop.isRunning(gameId)).toBe(stopAt !== 'done');
            expect(total.calls).toBe(sent.length - paused.length);
            if (stopAt === 'done') {
              const record = await registry.getGame(gameId);
              expect(
                record?.events.filter((event) => event.type === 'WOLF_VOTE_CAST'),
              ).toHaveLength(3);
            }
          }
          if (index < 20) continue;
          const id = old[index - 20]?.id;
          if (!id) throw new Error('找不到应释放的最旧局');
          expect((await get(id)).statusCode).toBe(410);
          await vi.advanceTimersByTimeAsync(0);
          const { paused, aborted } = modelOf(id);
          expect.soft(aborted.slice().sort()).toEqual(seats);
          expect.soft(loop.isRunning(id)).toBe(false);
          for (const call of paused) call.finish(status);
          await vi.advanceTimersByTimeAsync(0);
          expect((await get(id)).statusCode).toBe(410);
          expect((await registry.getGame(id))?.events).toEqual([]);
          expect.soft(callsOf(id)).toHaveLength(0);
          expect.soft(usageMetaLog.size).toBe(stopAt === 'chat' ? 0 : 24 - index);
          expect((await get(gameId)).statusCode).toBe(200);
        }
        for (const { id, total } of old) {
          const { sent, paused, aborted } = modelOf(id);
          expect.soft(sent).toHaveLength(total.calls + paused.length);
          expect.soft(aborted.slice().sort()).toEqual(seats);
          expect.soft(loop.isRunning(id)).toBe(false);
          expect.soft(usageOf(id).calls).toBe(0);
          expect(total.inputTokens).toBe(total.calls * 11);
          expect(total.outputTokens).toBe(total.calls * 7);
        }
        expect(errors).not.toHaveBeenCalled();
      } finally {
        for (const { id } of old) for (const call of modelOf(id).paused) call.finish(status);
        await vi.advanceTimersByTimeAsync(0);
        await app.close();
      }
    },
  );

  it('同一存储的另一实例释放查验局，只取消该局，其他局仍能提交和记账', async () => {
    const { store, registry, loop, modelOf, errors } = games('check');
    const session = await registry.createSession();
    async function start() {
      const { gameId } = await registry.createGame(session, {
        seed: 3,
        mode: 'slaughter-side',
        aiMode: 'model',
        playerSeat: 2,
      });
      expect(loop.start(session, gameId)).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      const model = modelOf(gameId);
      expect(model.paused.map((req) => req.seat)).toEqual([7]);
      expect(usageOf(gameId).calls).toBe(model.sent.length - 1);
      return { gameId, ...model };
    }
    const first = await start();
    const other = await start();
    await new GameRegistry(store).release(first.gameId);
    await vi.advanceTimersByTimeAsync(0);
    expect.soft(first.aborted).toEqual([7]);
    expect(other.aborted).toEqual([]);
    expect(loop.isRunning(other.gameId)).toBe(true);
    for (const call of [...first.paused, ...other.paused]) call.finish(200);
    await vi.advanceTimersByTimeAsync(0);
    expect.soft(callsOf(first.gameId)).toHaveLength(0);
    expect.soft(usageMetaLog.size).toBe(1);
    expect((await registry.getGame(first.gameId))?.events).toEqual([]);
    expect(usageOf(other.gameId).calls).toBe(other.sent.length);
    expect((await registry.getGame(other.gameId))?.applied.at(-1)).toMatchObject({
      type: 'SEER_CHECK',
      seat: 7,
    });
    expect(loop.isRunning(first.gameId)).toBe(false);
    expect(loop.isRunning(other.gameId)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('在局已实发后取消计一次，释放后同局号发起的新赛后请求仍能记账', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const { gameId } = await registry.createGame(await registry.createSession(), {
      seed: 3,
      mode: 'slaughter-side',
    });
    const controller = new AbortController();
    const query = [{ role: 'user' as const, content: '请复盘' }];
    const send = vi.fn<typeof fetch>(
      async (_, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    const pending = completeText(loadLlmConfig(), query, {
      gameId,
      seat: 1,
      signal: controller.signal,
      fetchImpl: send,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledOnce();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ failure: 'ABORTED' });
    expect(callsOf(gameId)).toMatchObject([{ failure: 'ABORTED', attempt: 1, ok: false }]);
    await registry.release(gameId);
    expect(usageMetaLog.size).toBe(0);
    const result = await completeText(loadLlmConfig(), query, {
      gameId,
      seat: 1,
      fetchImpl: async () => answer('本局总结'),
    });
    expect(result).toBe('本局总结');
    expect(callsOf(gameId)).toMatchObject([{ phase: 'POSTMORTEM', attempt: 1, ok: true }]);
    expect(usageMetaLog.size).toBe(1);
  });
});
