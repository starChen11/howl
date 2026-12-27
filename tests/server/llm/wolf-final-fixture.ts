import { expect, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { createLlmAgent } from '@server/ai/agent';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { decide, type DecideInput } from '@server/llm/client';
import type { Decision } from '@server/llm/schema';
import { callsOf } from '@server/llm/usage';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

export type FinalFaultPoint =
  | 'continuous'
  | 'after-append-degraded'
  | 'before-record-outcome'
  | 'after-record-outcome'
  | 'after-ready-written';

export type ModelReply = Decision | { hang: true };

/** 离线 SDK 替身：走真实 createLlmAgent + decide，只在 fetchImpl 响应或挂起触发超时。 */
export function hangingModelAgent(
  gameId: string,
  answer: (input: DecideInput) => ModelReply,
  mode: 'slaughter-side' | 'slaughter-all' = 'slaughter-side',
) {
  return createLlmAgent({
    gameId,
    mode,
    decideFn: (config, input) =>
      decide(
        {
          ...config,
          async fetchImpl(_url, init) {
            const reply = answer(input);
            if ('hang' in reply) {
              return new Promise<Response>((_resolve, reject) => {
                const signal = init?.signal;
                if (!signal) return;
                if (signal.aborted) {
                  reject(signal.reason);
                  return;
                }
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
              });
            }
            const message = {
              content: JSON.stringify(reply),
              reasoning_content: '不应采用的隐藏信息',
            };
            if (!input.onDelta) return Response.json({ choices: [{ message }] });
            const event = JSON.stringify({ choices: [{ delta: message }] });
            return new Response(`data: ${event}\n\ndata: [DONE]\n\n`, {
              headers: { 'Content-Type': 'text/event-stream' },
            });
          },
        },
        input,
      ),
  });
}

function injectFaultOnce(
  registry: GameRegistry,
  fault: FinalFaultPoint,
  actor: SeatId,
  stop: Error,
  onCrash: () => void,
) {
  if (fault === 'after-append-degraded') {
    const original = registry.appendEvents.bind(registry);
    const spy = vi.spyOn(registry, 'appendEvents').mockImplementation(async (...args) => {
      const matched = args[1].some(
        (event) =>
          event.type === 'DEGRADED' &&
          (event.payload as GameEventMap['DEGRADED']).seat === actor &&
          (event.payload as GameEventMap['DEGRADED']).phase === 'NIGHT_WOLF_CHAT',
      );
      if (!matched) return original(...args);
      spy.mockRestore();
      onCrash();
      await original(...args);
      throw stop;
    });
    return;
  }
  if (fault === 'before-record-outcome' || fault === 'after-record-outcome') {
    const original = registry.recordDecisionOutcome.bind(registry);
    const spy = vi.spyOn(registry, 'recordDecisionOutcome').mockImplementation(async (...args) => {
      const entry = args[1];
      if (
        entry.seat !== actor ||
        entry.phase !== 'NIGHT_WOLF_CHAT' ||
        entry.status !== 'degraded'
      ) {
        return original(...args);
      }
      spy.mockRestore();
      onCrash();
      if (fault === 'after-record-outcome') await original(...args);
      throw stop;
    });
    return;
  }
  if (fault === 'after-ready-written') {
    const original = registry.submit.bind(registry);
    const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
      const action = args[2];
      if (action.type !== 'WOLF_READY' || action.seat !== actor) return original(...args);
      spy.mockRestore();
      onCrash();
      await original(...args);
      throw stop;
    });
  }
}

export interface WolfFinalHarnessOptions {
  playerSeat: 1 | 2;
  actor: SeatId;
  fault: FinalFaultPoint;
  wolfChatMs?: number;
}

/** 真实 HTTP + GameLoop 离线夹具：保留所有调用可选参数，按故障点只抛一次。 */
export async function createWolfFinalHarness(options: WolfFinalHarnessOptions) {
  const { playerSeat, actor, fault, wolfChatMs = 10_000 } = options;
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(wolfChatMs));
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const stop = new Error(`狼聊最后准备中断:${fault}`);
  let crashed = false;
  let resumed = false;
  let hungCount = 0;

  const loop = new GameLoop({
    registry,
    channels,
    maxSteps: 1,
    makeDecider: (id, _aiMode, mode) =>
      hangingModelAgent(
        id,
        ({ ctx, instruction }) => {
          const seat = ctx.self.seat;
          if (instruction === undefined) {
            return seat === actor
              ? { action: 'chat', speech: '先刀五', reason: '首夜开场' }
              : { action: 'ready', reason: '开场暂不发言' };
          }
          if (seat !== actor) return { action: 'ready', reason: `${seat}号最终准备` };
          if (resumed || hungCount > 0) {
            return { action: 'chat', speech: '改刀九', reason: '不应出现的新刀口' };
          }
          hungCount += 1;
          return { hang: true };
        },
        mode,
      ),
  });

  const app = buildApp({ store, bus, channels, loop, logger: false });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  injectFaultOnce(registry, fault, actor, stop, () => {
    crashed = true;
  });

  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<{ gameId: string }>();
  const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] };
  const url = `/api/games/${gameId}`;

  const getRecord = async (): Promise<GameRecord> => {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('对局丢失');
    return record;
  };

  return {
    app,
    registry,
    gameId,
    stop,
    getRecord,
    crashed: () => crashed,
    hungCount: () => hungCount,
    isRunning: () => loop.isRunning(gameId),
    markResumed: () => {
      resumed = true;
    },
    loopErrors: () => errorSpy.mock.calls.filter((call) => call[0] === '[game-loop] 推进失败'),
    async markTurnReady() {
      const res = await app.inject({
        method: 'POST',
        url: `${url}/turn`,
        headers,
        payload: { status: 'ready' },
      });
      expect(res.statusCode).toBe(200);
    },
    async play() {
      const res = await app.inject({ method: 'POST', url: `${url}/play`, headers });
      expect(res.statusCode).toBe(202);
      await vi.advanceTimersByTimeAsync(0);
    },
    async postAction(action: Record<string, unknown>) {
      const current = await getRecord();
      const res = await app.inject({
        method: 'POST',
        url: `${url}/actions`,
        headers,
        payload: { expectedVersion: registry.stateOf(current).seq, action },
      });
      expect(res.statusCode).toBe(200);
      await vi.advanceTimersByTimeAsync(0);
    },
    async getView() {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(200);
      return res.json<{ version: number; view: ProjectedContext }>();
    },
  };
}

export type WolfFinalHarness = Awaited<ReturnType<typeof createWolfFinalHarness>>;

export interface FinalRecoveryExpectation {
  fault: FinalFaultPoint;
  playerSeat: 1 | 2;
  actor: SeatId;
  start: number;
  expectedSeats: readonly SeatId[];
  finalCallIndex: number;
  expectedThoughts: readonly (readonly [SeatId, string, string])[];
}

/** 校验中断瞬间落盘边界，确保故障精准命中目标调用点且尚未重问或补齐后续。 */
export async function assertMidCrashState(
  h: WolfFinalHarness,
  input: {
    fault: Exclude<FinalFaultPoint, 'continuous'>;
    actor: SeatId;
    start: number;
    preCrashSeats: readonly SeatId[];
  },
) {
  const { fault, actor, start, preCrashSeats } = input;
  expect(h.crashed()).toBe(true);
  expect(h.isRunning()).toBe(false);
  expect(h.loopErrors()).toEqual([['[game-loop] 推进失败', h.gameId, h.stop]]);

  const calls = callsOf(h.gameId);
  expect(calls.map((c) => c.seat)).toEqual(preCrashSeats);
  expect(calls.at(-1)).toMatchObject({
    seat: actor,
    ok: false,
    failure: 'TIMEOUT',
    errorCode: 'TIMEOUT',
    latencyMs: 4_000,
    attempt: 1,
    selection: 1,
  });

  const record = await h.getRecord();
  expect(h.registry.stateOf(record).phase).toBe('NIGHT_WOLF_CHAT');
  const faults = record.events.filter((e) => e.type === 'DEGRADED');

  const actorReady = record.events.filter(
    (e) =>
      e.type === 'WOLF_READY_MARKED' &&
      (e.payload as GameEventMap['WOLF_READY_MARKED']).seat === actor,
  );
  const degradedEntries = (record.decisionOutcomes ?? []).filter(
    (entry) =>
      entry.seat === actor && entry.phase === 'NIGHT_WOLF_CHAT' && entry.status === 'degraded',
  );
  // 原始行动与账本同写，调用真正的写入前没有任何半成品。
  if (fault === 'before-record-outcome') {
    expect(faults).toEqual([]);
    expect(actorReady).toEqual([]);
    expect(degradedEntries).toEqual([]);
    return;
  }
  expect(faults).toMatchObject([
    {
      visibleTo: 'wolves',
      ts: start + 4_000,
      payload: { seat: actor, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
    },
  ]);
  if (fault === 'after-record-outcome' || fault === 'after-append-degraded') {
    expect(degradedEntries[0]?.degradedSeq).toBe(faults[0]?.seq);
    expect(degradedEntries[0]?.reason).toBe('timeout');
    expect(actorReady).toEqual([]);
    expect(degradedEntries).toHaveLength(1);
    expect(degradedEntries[0]?.actionType).toBeUndefined();
    expect(degradedEntries[0]?.eventSeq).toBeUndefined();
    return;
  }
  expect(actorReady).toMatchObject([{ ts: start + 4_000, payload: { seat: actor } }]);
  expect(degradedEntries).toMatchObject([
    {
      seat: actor,
      status: 'degraded',
      reason: 'timeout',
      actionType: 'WOLF_READY',
      eventSeq: actorReady[0]?.seq,
      degradedSeq: faults[0]?.seq,
    },
  ]);
}
