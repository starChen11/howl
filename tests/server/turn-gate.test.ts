import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InputChannel, InputPrompt, PlayerInput } from '@shared/channels';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { TurnGate, turnKey } from '@server/channels/turn';
import { runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

import { advanceToDaySpeech } from '../helpers/day';

afterEach(() => vi.unstubAllEnvs());

describe('CR-020 · 真人回合可操作门闸', () => {
  it('客户端 blocked 时等待；改报 ready 后才放行并记录起点', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const key = turnKey('DAY_SPEECH', 12, 1);
    gate.report(key, 'blocked');
    let started = 0;
    const waiting = gate.waitForReady(key).then((at) => {
      started = at;
      return at;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toBe(0);
    gate.report(key, 'ready');
    const at = await waiting;
    expect(at).toBeGreaterThan(0);
    expect(gate.startedAtFor(key)).toBe(at);
    expect(gate.startedAtFor(turnKey('DAY_SPEECH', 13, 1))).toBeNull();
  });

  it('没有心跳且始终 blocked 时，超时后自动放行，不把整局挂住', async () => {
    const gate = new TurnGate({ timeoutMs: 20, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 20, 1);
    gate.report(key, 'blocked');
    const at = await gate.waitForReady(key);
    expect(at).toBeGreaterThan(0);
    expect(gate.startedAtFor(key)).toBe(at);
  });

  it('已经放行后，同 key 的下一次 wait 返回同一个起点（刷新不重置计时）', async () => {
    const gate = new TurnGate({ timeoutMs: 50, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 21, 1);
    gate.report(key, 'ready');
    const first = await gate.waitForReady(key);
    const second = await gate.waitForReady(key);
    expect(second).toBe(first);
  });

  it('下一个回合的 ready 不会抹掉上一个回合已经收到的 ready', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const first = turnKey('DAY_SHERIFF_VOTE', 41, 1);
    gate.report(first, 'ready');
    gate.report(turnKey('DAY_SHERIFF_VOTE', 42, 1), 'ready');
    const at = await Promise.race([
      gate.waitForReady(first),
      new Promise<number>((resolve) => setTimeout(() => resolve(-1), 100)),
    ]);
    expect(at).toBeGreaterThan(0);
  });

  it('没有界面的旧客户端完全不报状态时，初始等待后自动放行', async () => {
    const gate = new TurnGate({
      timeoutMs: 500,
      initialTimeoutMs: 20,
      pollMs: 5,
    });
    const at = await gate.waitForReady(turnKey('DAY_SPEECH', 50, 1));
    expect(at).toBeGreaterThan(0);
  });

  it('计时开始后 blocked 会冻结起点，ready 后只补回暂停的那段', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const key = turnKey('DAY_SPEECH', 60, 1);
    gate.report(key, 'ready');
    await gate.waitForReady(key);
    gate.report(key, 'blocked');
    expect(gate.isBlocked(key)).toBe(true);
    const atPause = Date.now();
    const remainingAtPause = atPause - (gate.startedAtFor(key, atPause) ?? atPause);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const later = Date.now();
    expect(later - (gate.startedAtFor(key, later) ?? later)).toBe(remainingAtPause);
    gate.report(key, 'ready');
    expect(gate.isBlocked(key)).toBe(false);
    expect(Date.now() - (gate.startedAtFor(key) ?? 0)).toBeLessThanOrEqual(remainingAtPause);
  });

  it('暂停后没有 blocked 心跳超时就自动解冻，不永久停表', async () => {
    const gate = new TurnGate({ timeoutMs: 20, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 70, 1);
    gate.report(key, 'ready');
    await gate.waitForReady(key);
    gate.report(key, 'blocked');
    expect(gate.isBlocked(key)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(gate.isBlocked(key)).toBe(false);
  });
});

async function until(condition: () => boolean, timeoutMs = 1_500): Promise<void> {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('等待接线超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** seed 15、玩家坐 2 号（狼）：走完首夜 → 全员不上警 → 白天第一个发言者是玩家。 */
async function daySpeechForPlayer() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const app = buildApp({ store, bus, channels });
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const created = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 15,
    playerSeat: 2,
  });
  const record = await advanceToDaySpeech(registry, session, created);
  const state = registry.stateOf(record);
  expect(state.phase).toBe('DAY_SPEECH');
  expect(state.speech?.startSeat).toBe(2);
  return { app, channels, registry, session, record, state };
}

describe('RFC-011 AC-15 / C-277 · runGame + TurnGate 接线', () => {
  it('blocked 时不调 input.read；ready 后才放行，计时从放行点起算', async () => {
    const { app, channels, registry, session, record, state } = await daySpeechForPlayer();
    const gate = channels.turnFor(record.gameId);
    const key = turnKey('DAY_SPEECH', state.day, 2);
    gate.report(key, 'blocked');

    let reads = 0;
    let prompt: InputPrompt | undefined;
    let resolveInput!: (value: PlayerInput) => void;
    const input: InputChannel = {
      read(p) {
        reads += 1;
        prompt = p;
        return new Promise<PlayerInput>((resolve) => {
          resolveInput = resolve;
        });
      },
      close() {},
    };

    const running = runGame({
      registry,
      session,
      gameId: record.gameId,
      input,
      output: { emit() {}, async flush() {} },
      decide: async () => ({ action: undefined }),
      turnGate: gate,
      maxSteps: 1,
    });

    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(reads).toBe(0);

    const readyAt = Date.now();
    gate.report(key, 'ready');
    await until(() => reads === 1);

    expect(prompt?.seat).toBe(2);
    expect(prompt?.kind).toBe('speech');
    expect(prompt?.timeoutMs).toBe(120_000);

    const startedAt = gate.startedAtFor(key);
    expect(startedAt).not.toBeNull();
    expect(startedAt as number).toBeGreaterThanOrEqual(readyAt);

    // 两个服务端计时接口都使用门闸的放行点：120 秒整，不是旧 60 秒。
    const res = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/timer`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      phase: string;
      startedAt: number | null;
      totalSeconds: number;
      remainingSeconds: number;
    }>();
    expect(body.phase).toBe('DAY_SPEECH');
    expect(body.totalSeconds).toBe(120);
    expect(body.remainingSeconds).toBe(120);
    expect(body.startedAt).toBe(startedAt);

    const view = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(view.statusCode).toBe(200);
    const timer = view.json<{
      timer: { totalSeconds: number; remainingSeconds: number };
    }>().timer;
    expect(timer.totalSeconds).toBe(120);
    expect(timer.remainingSeconds).toBe(120);

    resolveInput({ kind: 'speak', text: '我过关。' });
    await running;
  }, 10_000);

  it('计时开始后 blocked → input.pause，ready → input.resume', async () => {
    const { channels, registry, session, record, state } = await daySpeechForPlayer();
    const gate = channels.turnFor(record.gameId);
    const key = turnKey('DAY_SPEECH', state.day, 2);
    gate.report(key, 'ready');

    let reads = 0;
    let pauses = 0;
    let resumes = 0;
    let resolveInput!: (value: PlayerInput) => void;
    const input: InputChannel & { pause(): void; resume(): void } = {
      read() {
        reads += 1;
        return new Promise<PlayerInput>((resolve) => {
          resolveInput = resolve;
        });
      },
      close() {},
      pause() {
        pauses += 1;
      },
      resume() {
        resumes += 1;
      },
    };

    const running = runGame({
      registry,
      session,
      gameId: record.gameId,
      input,
      output: { emit() {}, async flush() {} },
      decide: async () => ({ action: undefined }),
      turnGate: gate,
      maxSteps: 1,
    });

    await until(() => reads === 1);
    expect(pauses).toBe(0);

    gate.report(key, 'blocked');
    await until(() => pauses === 1);
    expect(resumes).toBe(0);

    gate.report(key, 'ready');
    await until(() => resumes === 1);

    resolveInput({ kind: 'speak', text: '我过关。' });
    await running;
  }, 10_000);

  it('未 ready 的 /timer 与主视图都返回整轮；ready 后按 env override 从放行点起算', async () => {
    const { app, channels, session, record, state } = await daySpeechForPlayer();
    const gate = channels.turnFor(record.gameId);
    const key = turnKey('DAY_SPEECH', state.day, 2);
    gate.report(key, 'blocked');

    const before = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/timer`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(before.statusCode).toBe(200);
    const beforeBody = before.json<{
      phase: string;
      startedAt: number | null;
      totalSeconds: number;
      remainingSeconds: number;
    }>();
    expect(beforeBody.phase).toBe('DAY_SPEECH');
    expect(beforeBody.totalSeconds).toBe(120);
    expect(beforeBody.remainingSeconds).toBe(120);

    const viewBefore = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(viewBefore.statusCode).toBe(200);
    const timerBefore = viewBefore.json<{
      timer: { totalSeconds: number; remainingSeconds: number };
    }>().timer;
    expect(timerBefore.totalSeconds).toBe(120);
    expect(timerBefore.remainingSeconds).toBe(120);

    vi.stubEnv('HOWL_DAY_SPEECH_MS', '37000');
    gate.report(key, 'ready');
    const startedAt = await gate.waitForReady(key);

    const after = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/timer`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(after.statusCode).toBe(200);
    expect(after.json()).toMatchObject({
      phase: 'DAY_SPEECH',
      totalSeconds: 37,
      remainingSeconds: 37,
      startedAt,
    });

    const viewAfter = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(viewAfter.statusCode).toBe(200);
    expect(viewAfter.json<{ timer: unknown }>().timer).toMatchObject({
      totalSeconds: 37,
      remainingSeconds: 37,
      startedAt,
    });
  }, 10_000);
});
