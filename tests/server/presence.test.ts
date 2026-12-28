import { afterEach, expect, it, vi } from 'vitest';
import { GameLoop } from '@server/game-loop';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { ChannelRegistry } from '@server/channels/session';
import { StreamBus } from '@server/stream/bus';
import { buildApp } from '@server/app';
import { MatchPresence } from '@server/presence';
import { HttpInputChannel } from '@server/channels/http';
import { viewTimer } from '@server/routes/turn-timer';
import { scriptedAgent, type Decider } from '@server/ai/agent';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function harness(decide: Decider = scriptedAgent) {
  vi.stubEnv('HOWL_FAKE_AI', '1');
  const store = new InMemoryMetaStore(),
    bus = new StreamBus(),
    channels = new ChannelRegistry(bus),
    registry = new GameRegistry(store);
  const loop = new GameLoop({ registry, channels, makeDecider: () => decide });
  const app = buildApp({ store, bus, channels, loop });
  return { registry, app, loop, channels };
}

it('整局心跳与操作门闸分别冻结。30 秒暂停，恢复只用剩余时间', async () => {
  vi.useFakeTimers();
  const input = new HttpInputChannel({ now: Date.now });
  const expire = vi.fn();
  const live = new MatchPresence((p) => input.setSuspended(p), expire);
  const answer = vi.fn();
  void input.read({ seat: 1, kind: 'speech', timeoutMs: 60000 }).then(answer);
  await vi.advanceTimersByTimeAsync(10000);
  expect(live.beat()).toBe(true);
  await vi.advanceTimersByTimeAsync(29999);
  expect(live.suspended).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(live.suspended).toBe(true);
  const then = live.now();
  const next = vi.fn();
  void live.wait().then(next);
  await vi.advanceTimersByTimeAsync(222000);
  expect(live.now()).toBe(then);
  expect(answer).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  expect(live.beat()).toBe(true);
  await vi.advanceTimersByTimeAsync(19999);
  expect(next).toHaveBeenCalledOnce();
  expect(answer).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(answer).toHaveBeenCalledOnce();
  expect(expire).not.toHaveBeenCalled();
  live.stop();
});

it('离线满五分钟不接受迟到心跳，睡眠唤醒不能复活旧局', async () => {
  vi.useFakeTimers();
  const expire = vi.fn(),
    life = new MatchPresence(() => {}, expire);
  vi.setSystemTime(Date.now() + 300000);
  expect(life.beat()).toBe(false);
  expect(life.signal.aborted).toBe(true);
  expect(expire).toHaveBeenCalledOnce();
  await expect(life.wait()).rejects.toThrow();
});

it('暂停冻结狼聊和玩家的剩余时间，重新入场后余量相同', async () => {
  vi.useFakeTimers();
  const { registry, channels, app } = harness();
  const session = await registry.createSession();
  const record = await registry.createGame(session, { mode: 'slaughter-side', seed: 1 });
  const state = registry.stateOf(record);
  const life = new MatchPresence(
    () => {},
    () => {},
  );
  channels.presence.set(record.gameId, life);
  const left = () => viewTimer(record, state, channels)?.remainingSeconds;
  const initial = left();
  await vi.advanceTimersByTimeAsync(30000);
  expect(left()).toBe(Number(initial) - 30);
  await vi.advanceTimersByTimeAsync(105000);
  expect(left()).toBe(Number(initial) - 30);
  life.beat();
  expect(left()).toBe(Number(initial) - 30);
  await vi.advanceTimersByTimeAsync(1000);
  expect(left()).toBe(Number(initial) - 31);
  life.stop();
  await app.close();
});

it('首页只读不续命，整局到期取消及释放，不能继续、恢复或伪造复盘', async () => {
  let calls = 0;
  const { app, channels, registry, loop } = harness(async (p) => {
    calls++;
    return scriptedAgent(p);
  });
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  const session = await registry.createSession();
  const game = await registry.createGame(session, { seed: 1, mode: 'slaughter-side' });
  const id = game.gameId,
    headers = { cookie: 'session=' + session.id };
  loop.start(session, id);
  const read = async () =>
    (await app.inject({ method: 'GET', url: '/api/continue', headers })).json();
  await vi.advanceTimersByTimeAsync(30000);
  const count = calls;
  const frozen = await registry.getGame(id);
  expect((await read()).game).toMatchObject({ gameId: id, suspended: true });
  await vi.advanceTimersByTimeAsync(269999);
  expect((await registry.getGame(id))?.events).toEqual(frozen?.events);
  expect(calls).toBe(count);
  expect((await read()).game.suspended).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(loop.isRunning(id)).toBe(false);
  expect(channels.presence.has(id)).toBe(false);
  expect((await read()).game).toBeNull();
  const stale = await registry.getGame(id);
  expect(stale).toMatchObject({ status: 'abandoned', events: [] });
  expect(stale?.snapshot).toBeUndefined();
  const play = await app.inject({ method: 'POST', url: '/api/games/' + id + '/play', headers });
  expect(play.statusCode).toBe(410);
  vi.useRealTimers();
  await app.close();
});

it('继续同一场不重建，主动退出和新开只取消同一浏览器的在途任务', async () => {
  const finished = vi.fn();
  const { app, channels, registry } = harness(
    async ({ signal }) =>
      new Promise((resolve) => {
        signal?.addEventListener(
          'abort',
          () => {
            finished();
            resolve({ action: undefined });
          },
          { once: true },
        );
      }),
  );
  const session = await registry.createSession(),
    other = await registry.createSession();
  const headers = { cookie: 'session=' + session.id };
  const create = async () =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/games',
        headers,
        payload: { seed: 1, mode: 'slaughter-side', aiMode: 'scripted' },
      })
    ).json().gameId as string;
  const post = (id: string, op: string, h = headers) =>
    app.inject({ method: 'POST', url: '/api/games/' + id + '/' + op, headers: h });
  const first = await create();
  expect((await post(first, 'play')).statusCode).toBe(202);
  const life = channels.presence.get(first);
  expect((await post(first, 'play')).statusCode).toBe(200);
  expect(channels.presence.get(first)).toBe(life);
  expect((await post(first, 'exit', { cookie: 'session=' + other.id })).statusCode).toBe(404);
  expect((await post(first, 'heartbeat', { cookie: 'session=' + other.id })).statusCode).toBe(404);
  expect((await post(first, 'heartbeat')).json()).toEqual({ status: 'active' });
  const second = await create();
  expect(life?.signal.aborted).toBe(true);
  expect((await registry.getGame(first))?.status).toBe('abandoned');
  expect(
    (await app.inject({ method: 'GET', url: '/api/games/' + first + '/truth', headers }))
      .statusCode,
  ).toBe(410);
  expect((await post(first, 'input')).statusCode).toBe(410);
  expect((await post(second, 'play')).statusCode).toBe(202);
  expect(channels.presence.get(second)).not.toBe(life);
  expect((await post(second, 'exit')).json()).toEqual({ status: 'abandoned' });
  expect((await post(second, 'exit')).json()).toEqual({ status: 'abandoned' });
  expect(finished).toHaveBeenCalledTimes(2);
  expect(channels.presence.size).toBe(0);
  await app.close();
});
