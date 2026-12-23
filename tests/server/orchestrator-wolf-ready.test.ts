import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { turnKey } from '@server/channels/turn';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { modelAgent } from './orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_WOLF_CHAT_MS', '100000');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const wolves = [1, 4, 8] as const;

async function wolfTable(playerSeat: 1 | 8) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    seed: 3,
    mode: 'slaughter-side',
    aiMode: 'model',
    playerSeat,
  });
  const trace: string[] = [];
  const decide = modelAgent(gameId, ({ ctx, instruction, seq }) => {
    const seat = ctx.self.seat;
    trace.push(instruction === undefined ? 'chat' : 'ready');
    return instruction === undefined
      ? { action: 'chat', speech: `${seat} 号建议刀五，消息 ${seq}`, reason: `${seat} 号讨论` }
      : { action: 'ready', reason: `${seat} 号同意` };
  });
  async function latest() {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('对局丢失');
    return record;
  }
  const deps = {
    registry,
    session,
    gameId,
    decide,
    maxSteps: 1,
    wolfAiReady: 'model' as const,
    phaseTimers: DEFAULT_PHASE_TIMERS,
    output: { emit: vi.fn(), async flush() {} },
  };
  return { deps, store, latest, trace };
}

function expectWolfVote(record: GameRecord, order: number[], at: number, after = 0) {
  const events = record.events.filter((e) => e.seq > after);
  expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
  expect(
    record.applied.filter((a) => a.version >= after && a.type === 'WOLF_READY').map((a) => a.seat),
  ).toEqual(order);
  expect(events.filter((e) => e.type === 'WOLF_READY_MARKED').map((e) => e.payload)).toEqual(
    order.map((seat) => ({ seat })),
  );
  expect(events.filter((e) => e.type === 'PHASE_CHANGED')).toMatchObject([
    { ts: at, payload: { from: 'NIGHT_WOLF_CHAT', to: 'NIGHT_WOLVES' } },
  ]);
  // 真人和系统补位均不产生动机，每条模型动机都对应本夜真实采纳的动作。
  const adopted = record.applied.filter((a) => a.version >= after && a.seat !== record.playerSeat);
  expect(events.filter((e) => e.type === 'AI_THOUGHT')).toMatchObject(
    adopted.map(({ seat, type }) => ({
      visibleTo: `self:${seat}`,
      payload: {
        seat,
        decisionAction: type,
        reason: `${seat} 号${type === 'WOLF_READY' ? '同意' : '讨论'}`,
      },
    })),
  );
}

describe('C-454 · 狼聊准备只提交一次', () => {
  it.each([1, 8] as const)('%i 号 POST 准备已落盘，skip 只唤醒挂起的通道', async (seat) => {
    const { deps, store, latest, trace } = await wolfTable(seat);
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const app = buildApp({ store, bus, channels, logger: false });
    const { gameId, session, registry } = deps;
    const { input, output } = channels.forGame(gameId);
    const read = vi.spyOn(input, 'read');
    const turnGate = channels.turnFor(gameId);
    turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, seat), 'ready');
    try {
      const running = runGame({ ...deps, input, output, turnGate });
      await vi.advanceTimersByTimeAsync(31_000);
      const pending = read.mock.results.at(-1)?.value;
      expect(pending).toBeDefined();
      const ts = Date.now();
      const expectedVersion = registry.stateOf(await latest()).seq;
      const reply = await app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/actions`,
        headers: { cookie: `session=${session.id}` },
        payload: { expectedVersion, action: { type: 'WOLF_READY', ts, seat } },
      });
      expect(reply.statusCode).toBe(200);
      expect(reply.json()).toMatchObject({
        version: expectedVersion + 1,
        events: expect.arrayContaining([
          expect.objectContaining({ type: 'WOLF_READY_MARKED', payload: { seat } }),
        ]),
      });
      expect(await pending).toMatchObject({ kind: 'skip' });
      await running;
      expect(trace).toEqual(['chat', 'chat', 'ready', 'ready']);
      expectWolfVote(await latest(), [seat, ...wolves.filter((w) => w !== seat)], ts);
    } finally {
      input.close();
      await app.close();
    }
  });

  it.each([1, 8] as const)('%i 号只发一句，队友先准备，100 秒时只补玩家', async (seat) => {
    const { deps, latest } = await wolfTable(seat);
    const start = Date.now();
    const teammates = wolves.filter((w) => w !== seat);
    const ticks = [16_000, 99_999, 100_000];
    let spoke = false;
    await runGame({
      ...deps,
      input: {
        async read() {
          if (!spoke) {
            spoke = true;
            return { kind: 'speak', text: '我也建议刀五。' };
          }
          const next = ticks.shift();
          if (next === undefined) throw new Error('狼聊到期仍在等输入');
          const state = deps.registry.stateOf(await latest());
          expect(state.phase).toBe('NIGHT_WOLF_CHAT');
          expect(state.wolfReady ?? []).toEqual(Date.now() === start ? [] : teammates);
          vi.setSystemTime(start + next);
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
    });
    expect(ticks).toEqual([]);
    const record = await latest();
    expect(record.applied.filter((a) => a.type === 'WOLF_CHAT' && a.seat === seat)).toHaveLength(1);
    expectWolfVote(record, [...teammates, seat], start + 100_000);
  });
});

it.each([false, true])(
  'C-455 · 首夜玩家发言为 %s，次夜 8 号等到玩家准备后才给最终意见',
  async (spoke) => {
    const { deps, latest, trace } = await wolfTable(1);
    const { registry, session } = deps;
    async function play(action: Action) {
      const game = await latest();
      const result = await registry.submit(session, game, action, registry.stateOf(game).seq);
      if (!result.ok) throw new Error(result.code);
      expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    }
    const ts = Date.now();
    if (spoke) await play({ type: 'WOLF_CHAT', seat: 1, ts, text: '首夜先听意见' });
    for (const seat of wolves) await play({ type: 'WOLF_READY', seat, ts });
    for (const seat of wolves) await play({ type: 'WOLF_VOTE', seat, ts, target: 'abstain' });
    const { seats } = registry.stateOf(await latest());
    const seer = seats.find((s) => s.role === 'seer');
    const witch = seats.find((s) => s.role === 'witch');
    if (!seer || !witch) throw new Error('缺少神职');
    await play({ type: 'SEER_CHECK', seat: seer.seat, ts, target: 1 });
    await play({ type: 'WITCH_ACT', seat: witch.seat, ts, potion: 'none' });
    expect(registry.stateOf(await latest()).phase).toBe('DAY_SHERIFF_SIGNUP');
    vi.setSystemTime(ts + 45_000);
    await play({ type: 'SELF_EXPOSE', seat: 4, ts: Date.now() });
    const secondNight = registry.stateOf(await latest());
    expect(secondNight.phase).toBe('NIGHT_WOLF_CHAT');
    await runGame({
      ...deps,
      input: {
        async read() {
          expect(trace).toEqual(['chat']);
          trace.push('read');
          const state = registry.stateOf(await latest());
          expect(state.wolfReady ?? []).toEqual([]);
          return { kind: 'skip' };
        },
        close() {},
      },
    });
    expect(trace).toEqual(['chat', 'read', 'ready']);
    expectWolfVote(await latest(), [1, 8], ts + 45_000, secondNight.seq);
  },
);
