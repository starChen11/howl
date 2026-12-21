import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InputPrompt, PlayerInput } from '@shared/channels';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { turnKey } from '@server/channels/turn';
import { GameLoop, resolveWolfReadyMs } from '@server/game-loop';
import { defaultActionFor, nextActor, seatToSpeak } from '@server/orchestrator';
import { scriptedAgent } from '@server/ai/agent';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

import { advanceToDaySpeech } from '../helpers/day';

/**
 * RFC-012 §5 AC-16 / AC-17：整局入口 / 不双写。
 *
 * 一局从开局推进到 `FINISHED`；玩家席位由输入通道兑现；跑完不再重复启动。
 */

beforeEach(() => {
  // 这组测试只验证整局入口；RUL-14 的 5 秒默认准备门槛由 resolveWolfReadyMs 单测锁定。
  vi.stubEnv('HOWL_WOLF_READY_MS', '0');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function makeHarness() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const registry = new GameRegistry(store);
  const loop = new GameLoop({
    registry,
    channels,
    makeDecider: () => scriptedAgent,
  });
  const app = buildApp({ store, bus, channels, loop });
  return { app, registry, channels, loop, bus };
}

describe('AC-16 · 一局能从开局跑到 FINISHED', () => {
  it('RUL-14 / C-248：脚本局准备门槛默认 5 秒，环境变量可缩短到 0', () => {
    expect(resolveWolfReadyMs({})).toBe(5_000);
    expect(resolveWolfReadyMs({ HOWL_WOLF_READY_MS: '0' })).toBe(0);
  });

  it('POST /play 后，轮询到 FINISHED；事件流 seq 连续', async () => {
    const { app, registry } = await makeHarness();
    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      // seed 1 + 1 号：村民席位，测试只需在白天发言
      payload: { mode: 'slaughter-side', seed: 1, playerSeat: 1 },
    });
    const raw = created.headers['set-cookie'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    const cookie = String(header).split(';')[0] ?? '';
    const { gameId } = created.json<{ gameId: string }>();

    const started = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/play`,
      headers: { cookie },
    });
    expect(started.statusCode).toBe(202);

    // 玩家席位一出现就给一句话（脚本 AI 负责其余）
    const answer = async () => {
      const record = await registry.getGame(gameId);
      if (record === undefined) return;
      // 这个测试模拟一个“无界面客户端”：它要在能操作时上报 ready，服务端才开始计时。
      await app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/turn`,
        headers: { cookie },
        payload: { status: 'ready' },
      });
      const state = registry.stateOf(record);
      const playerSeat = state.seats.find((seat) => seat.isPlayer)?.seat;
      const isSheriffPhase =
        state.phase.startsWith('DAY_SHERIFF') || state.phase === 'DAY_BADGE_TRANSFER';

      // RFC-022：玩家在竞选/警徽阶段的默认动作由服务端算（UI 接入前，测试也走同一条路）。
      if (isSheriffPhase && playerSeat !== undefined) {
        const actor = seatToSpeak(state) ?? nextActor(state);
        if (actor !== playerSeat) return;
        const action = defaultActionFor(state, playerSeat);
        if (action === undefined) return;
        await app.inject({
          method: 'POST',
          url: `/api/games/${gameId}/actions`,
          headers: { cookie },
          payload: { action, expectedVersion: record.events.length },
        });
        return;
      }

      if (state.phase === 'DAY_VOTE' || state.phase === 'DAY_VOTE_RUNOFF') {
        const voters = state.seats.filter((seat) => seat.alive).map((seat) => seat.seat);
        const voted = new Set((state.votes ?? []).map((vote) => vote.seat));
        const voter = voters.find((seat) => !voted.has(seat));
        if (voter === undefined || !state.seats.find((s) => s.seat === voter)?.isPlayer) return;

        const target =
          state.phase === 'DAY_VOTE_RUNOFF' ? (state.runoff?.[0] ?? voter) : ('abstain' as const);
        await app.inject({
          method: 'POST',
          url: `/api/games/${gameId}/actions`,
          headers: { cookie },
          payload: {
            action: { type: 'VOTE', ts: Date.now(), seat: voter, target },
            expectedVersion: record.events.length,
          },
        });
        return;
      }

      if (state.phase === 'DAY_PK_SPEECH') {
        const runoff = state.runoff ?? [];
        const spoken = new Set(state.speech?.spoken ?? []);
        const speaker = state.seats
          .filter((seat) => seat.alive && runoff.includes(seat.seat) && !spoken.has(seat.seat))
          .map((seat) => seat.seat)
          .find((seat) => state.seats.find((s) => s.seat === seat)?.isPlayer);
        if (speaker !== undefined) {
          await app.inject({
            method: 'POST',
            url: `/api/games/${gameId}/actions`,
            headers: { cookie },
            payload: {
              action: { type: 'SPEECH_SKIP', ts: Date.now(), seat: speaker },
              expectedVersion: record.events.length,
            },
          });
        }
        return;
      }

      if (state.phase !== 'DAY_SPEECH') return;
      const speaker = state.speech;
      if (speaker === undefined) return;
      const pending = state.seats
        .filter((seat) => seat.alive)
        .map((seat) => seat.seat)
        .find((seat) => !speaker.spoken.includes(seat));
      if (pending === undefined || !state.seats.find((s) => s.seat === pending)?.isPlayer) return;

      await app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/actions`,
        headers: { cookie },
        payload: {
          action: { type: 'SPEECH', ts: Date.now(), seat: pending, text: '我来说一句' },
          expectedVersion: record.events.length,
        },
      });
    };

    for (let tick = 0; tick < 800; tick += 1) {
      const record = await registry.getGame(gameId);
      if (record?.status === 'finished') break;
      await answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const final = await registry.getGame(gameId);
    expect(final?.status).toBe('finished');
    expect(final?.events.filter((event) => event.type === 'REJECTED')).toEqual([]);
    const seqs = final?.events.map((event) => event.seq) ?? [];
    expect(seqs).toEqual(seqs.map((_value, index) => index + 1));
  });

  it('重复 POST /play 不会开两个循环', async () => {
    // 用一个「永远不返回」的 decider 把循环挂住，才能稳定观察到「已在运行」。
    const store = new InMemoryMetaStore();
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const registry = new GameRegistry(store);
    const loop = new GameLoop({
      registry,
      channels,
      makeDecider: () => async () => new Promise(() => undefined) as never,
    });
    const app = buildApp({ store, bus, channels, loop });
    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side', seed: 7 },
    });
    const raw = created.headers['set-cookie'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    const cookie = String(header).split(';')[0] ?? '';
    const { gameId } = created.json<{ gameId: string }>();

    const first = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/play`,
      headers: { cookie },
    });
    const second = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/play`,
      headers: { cookie },
    });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ started: false });
  });
});

describe('C-122 · 同一会话多局时只推进指定的那一局', () => {
  it('启动第一局，第二局不受影响', async () => {
    const { app, registry } = await makeHarness();

    const first = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side', seed: 15 },
    });
    const rawFirst = first.headers['set-cookie'];
    const cookie = String(Array.isArray(rawFirst) ? rawFirst[0] : rawFirst).split(';')[0] ?? '';
    const firstId = first.json<{ gameId: string }>().gameId;

    const second = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side', seed: 16 },
      headers: { cookie },
    });
    const secondId = second.json<{ gameId: string }>().gameId;
    expect(secondId).not.toBe(firstId);

    const secondBefore = (await registry.getGame(secondId))?.events.length ?? 0;

    await app.inject({
      method: 'POST',
      url: `/api/games/${firstId}/play`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    const firstAfter = await registry.getGame(firstId);
    const secondAfter = await registry.getGame(secondId);

    expect(firstAfter?.events.length ?? 0).toBeGreaterThan(1);
    expect(secondAfter?.events.length ?? 0).toBe(secondBefore);
  });
});

describe('RFC-021 AC2 · env 进入 GameLoop 的实际等待', () => {
  it('HOWL_DAY_SPEECH_MS=37000 时，玩家 input.read 的 timeoutMs 也是 37000', async () => {
    vi.stubEnv('HOWL_DAY_SPEECH_MS', '37000');
    const store = new InMemoryMetaStore();
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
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

    channels.turnFor(record.gameId).report(turnKey('DAY_SPEECH', state.day, 2), 'ready');
    const channel = channels.forGame(record.gameId);
    let prompt: InputPrompt | undefined;
    channel.input.read = async (next): Promise<PlayerInput> => {
      prompt = next;
      return { kind: 'speak', text: '我过。' };
    };

    const loop = new GameLoop({
      registry,
      channels,
      makeDecider: () => scriptedAgent,
      maxSteps: 1,
    });
    expect(loop.start(session, record.gameId)).toBe(true);
    await waitUntil(() => prompt !== undefined);

    expect(prompt?.seat).toBe(2);
    expect(prompt?.timeoutMs).toBe(37_000);
    await waitUntil(() => !loop.isRunning(record.gameId));
  }, 10_000);
});

async function waitUntil(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('等待 GameLoop 接线超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
