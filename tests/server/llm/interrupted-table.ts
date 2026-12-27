import { expect, vi } from 'vitest';

import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';
import type { ProjectedContext } from '@shared/project';
import { createLlmAgent, type Decider } from '@server/ai/agent';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { decide, type DecideInput } from '@server/llm/client';
import type { Decision } from '@server/llm/schema';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry, type GameRecord, type SubmitOptions } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

export type TargetPhase = 'DAY_SHERIFF_SIGNUP' | 'DAY_SHERIFF_SPEECH';

export function expectSpeechEvidence(
  snapshot: ReturnType<typeof buildReplaySnapshot>,
  seq: number,
  text: string | undefined,
  reason: string | undefined,
) {
  const speech = snapshot.timeline.find((t) => t.seq === seq);
  expect(speech?.evidence).toMatchObject({ kind: 'speech', seat: 2, text });
  const next = { seat: 3, reason: '三号接续理由' };
  if (reason === undefined) {
    expect(speech?.evidence).not.toHaveProperty('thoughtSeq');
    expect(snapshot.thoughts).toMatchObject([next]);
    expect(snapshot.thoughts).toHaveLength(1);
  } else {
    expect(speech?.evidence).toMatchObject({ thoughtSeq: seq + 1 });
    expect(snapshot.thoughts).toMatchObject([{ seq: seq + 1, seat: 2, reason }, next]);
    expect(snapshot.thoughts).toHaveLength(2);
  }
}

export interface TableView {
  record: GameRecord;
  state: ReturnType<GameRegistry['stateOf']>;
  view: ProjectedContext;
}

export interface SubmitCrash {
  readonly error: Error;
  readonly hits: () => number;
  readonly committedEventSeq: () => number | undefined;
  readonly committedVersion: () => number | undefined;
  readonly passedOptions: () => SubmitOptions | undefined;
}

export function sdkResponse(content: string, init?: RequestInit): Response {
  const isStream = typeof init?.body === 'string' && init.body.includes('"stream":true');
  const message = { content, reasoning_content: '不应采用的隐藏推理' };
  if (!isStream) return Response.json({ choices: [{ message }] });
  const frame = JSON.stringify({ choices: [{ delta: message }] });
  return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

export function decisionAgent(
  gameId: string,
  responder: (input: DecideInput, init?: RequestInit) => Decision | Response | Promise<Response>,
): Decider {
  return createLlmAgent({
    gameId,
    mode: 'slaughter-side',
    decideFn: (config, input) =>
      decide(
        {
          ...config,
          fetchImpl: async (_url, init) => {
            const out = await responder(input, init);
            return out instanceof Response ? out : sdkResponse(JSON.stringify(out), init);
          },
        },
        input,
      ),
  });
}

/**
 * 在真实提交成功并落盘后抛一次异常，原样保留 submit 全部参数（含可选 SubmitOptions）。
 * 只在引擎真正接受写入（ok && 非 REJECTED）且命中条件时触发一次并恢复原方法。
 */
export function crashAfterSubmit(
  registry: GameRegistry,
  match: (action: Action, options?: SubmitOptions) => boolean,
  message = '提交成功后中断',
): SubmitCrash {
  const error = new Error(message);
  const original = registry.submit.bind(registry);
  let hits = 0;
  let committedEventSeq: number | undefined;
  let committedVersion: number | undefined;
  let passedOptions: SubmitOptions | undefined;
  const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
    const [, , action, , options] = args;
    const result = await original(...args);
    if (
      !result.ok ||
      result.events.some((event) => event.type === 'REJECTED') ||
      !match(action, options)
    ) {
      return result;
    }
    hits += 1;
    committedEventSeq = result.events[0]?.seq;
    committedVersion = result.version;
    passedOptions = options;
    spy.mockRestore();
    throw error;
  });
  return {
    error,
    hits: () => hits,
    committedEventSeq: () => committedEventSeq,
    committedVersion: () => committedVersion,
    passedOptions: () => passedOptions,
  };
}

export interface InterruptedTableOptions {
  phase: TargetPhase;
  playerSeat: 1 | 2;
  maxSteps: number;
  phaseMs?: number;
  candidates?: readonly SeatId[];
  makeDecider: (gameId: string) => Decider;
}

/** 真实建局（种子 3）并按真实引擎路径推进到警长上警（版本 15）或警上发言（版本 26）。 */
export async function setupInterruptedTable(options: InterruptedTableOptions) {
  const envName =
    options.phase === 'DAY_SHERIFF_SPEECH' ? 'HOWL_SHERIFF_SPEECH_MS' : 'HOWL_SHERIFF_SIGNUP_MS';
  vi.stubEnv(envName, String(options.phaseMs ?? 120_000));

  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const makeDecider = vi.fn((id: string) => options.makeDecider(id));
  const loop = new GameLoop({
    registry,
    channels,
    makeDecider,
    maxSteps: options.maxSteps,
  });
  const app = buildApp({ store, bus, channels, loop, logger: false });
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: {
      seed: 3,
      mode: 'slaughter-side',
      aiMode: 'model',
      playerSeat: options.playerSeat,
    },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<{ gameId: string }>();
  const cookie = String(created.headers['set-cookie']).split(';')[0] ?? '';
  const headers = { cookie };
  const session = await registry.getSession(cookie.split('=')[1] ?? '');
  let record = await registry.getGame(gameId);
  if (!session || !record) throw new Error('会话或对局丢失');

  const apply = async (action: Action) => {
    const cur = await registry.getGame(gameId);
    if (!cur) throw new Error('对局丢失');
    const res = await registry.submit(session, cur, action, registry.stateOf(cur).seq);
    if (!res.ok) throw new Error(res.code);
    record = res.record;
  };

  const initState = registry.stateOf(record);
  const wolves = initState.seats.filter((seat) => seat.role === 'wolf');
  for (const { seat } of wolves) await apply({ type: 'WOLF_READY', seat, ts: Date.now() });
  for (const { seat } of wolves) {
    await apply({ type: 'WOLF_VOTE', seat, target: 'abstain', ts: Date.now() });
  }
  const seer = initState.seats.find((seat) => seat.role === 'seer');
  const witch = initState.seats.find((seat) => seat.role === 'witch');
  if (!seer || !witch) throw new Error('缺少神职');
  await apply({ type: 'SEER_CHECK', seat: seer.seat, target: 1, ts: Date.now() });
  await apply({ type: 'WITCH_ACT', seat: witch.seat, potion: 'none', ts: Date.now() });

  if (options.phase === 'DAY_SHERIFF_SPEECH') {
    const candidates: readonly SeatId[] = options.candidates ?? [2, 3];
    for (const { seat } of initState.seats) {
      await apply({
        type: 'SHERIFF_SIGNUP',
        seat,
        run: candidates.includes(seat),
        ts: Date.now(),
      });
    }
    expect(registry.stateOf(record)).toMatchObject({ phase: 'DAY_SHERIFF_SPEECH', seq: 26 });
  } else {
    expect(registry.stateOf(record)).toMatchObject({ phase: 'DAY_SHERIFF_SIGNUP', seq: 15 });
  }

  const url = `/api/games/${gameId}`;

  async function readState(): Promise<TableView> {
    const current = await registry.getGame(gameId);
    if (!current) throw new Error('对局丢失');
    const viewRes = await app.inject({ method: 'GET', url, headers });
    expect(viewRes.statusCode).toBe(200);
    const { version, view } = viewRes.json<{ version: number; view: ProjectedContext }>();
    const state = registry.stateOf(current);
    expect(version).toBe(state.seq);
    return { record: current, state, view };
  }

  async function play(advanceMs = 0, expectStopped = true): Promise<TableView> {
    const res = await app.inject({ method: 'POST', url: `${url}/play`, headers });
    expect(res.statusCode).toBe(202);
    await vi.advanceTimersByTimeAsync(advanceMs);
    if (expectStopped) expect(loop.isRunning(gameId)).toBe(false);
    return readState();
  }

  async function markTurnReady(): Promise<void> {
    const res = await app.inject({
      method: 'POST',
      url: `${url}/turn`,
      headers,
      payload: { status: 'ready' },
    });
    expect(res.statusCode).toBe(200);
  }

  async function submitPlayerAction(action: Action): Promise<TableView> {
    const current = await registry.getGame(gameId);
    if (!current) throw new Error('对局丢失');
    const res = await app.inject({
      method: 'POST',
      url: `${url}/actions`,
      headers,
      payload: { expectedVersion: registry.stateOf(current).seq, action },
    });
    expect(res.statusCode).toBe(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.isRunning(gameId)).toBe(false);
    return readState();
  }

  function snapshotOf(current: GameRecord, state: ReturnType<GameRegistry['stateOf']>) {
    return buildReplaySnapshot(state, current.events, {
      gameId,
      seed: 3,
      finishedAt: Date.now(),
      playerSeat: options.playerSeat,
    });
  }

  return {
    app,
    registry,
    loop,
    gameId,
    headers,
    url,
    makeDecider,
    consoleError,
    readState,
    play,
    markTurnReady,
    submitPlayerAction,
    snapshotOf,
  };
}

export type InterruptedTable = Awaited<ReturnType<typeof setupInterruptedTable>>;

export function expectCrashLogged(ctx: InterruptedTable, crash: SubmitCrash): void {
  expect(crash.hits()).toBe(1);
  expect(ctx.consoleError).toHaveBeenCalledTimes(1);
  expect(ctx.consoleError).toHaveBeenCalledWith('[game-loop] 推进失败', ctx.gameId, crash.error);
}
