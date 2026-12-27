import { expect, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { DEGRADATION_REASON_LABELS, type DegradationReason } from '@shared/degradation';
import type { SeatId } from '@shared/domain';
import type { EventEnvelope, GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import type { Decider } from '@server/ai/agent';
import {
  decisionOutcomeReport,
  degradationStateFor,
  type DecisionOutcomeFlag,
} from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import type { Decision } from '@server/llm/schema';
import { callsOf } from '@server/llm/usage';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore, type MetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';

import type { InterruptedTable, TableView } from './interrupted-table';

export const AI_SEATS: readonly SeatId[] = [1, 3, 4, 5, 6, 7, 8, 9];

export interface SeatExpectation {
  seat: SeatId;
  run: boolean;
  calls: number;
  degradedReason?: DegradationReason;
  cancelled?: boolean;
  flags?: DecisionOutcomeFlag[];
  thoughtReason?: string;
}

export const adopted = (seat: SeatId, run = false): SeatExpectation => ({
  seat,
  run,
  calls: 1,
  thoughtReason: `${seat}号${run ? '上警' : '不上警'}理由`,
});
export const degradedSpec = (
  seat: SeatId,
  degradedReason: DegradationReason,
  flags: DecisionOutcomeFlag[],
): SeatExpectation => ({ seat, run: false, calls: 2, degradedReason, flags });
export const cancelledSpec = (seat: SeatId): SeatExpectation => ({
  seat,
  run: false,
  calls: 1,
  cancelled: true,
  flags: ['cancelled'],
});

export function signupReply(specs: readonly SeatExpectation[], seat: SeatId): Decision {
  const spec = specs.find((item) => item.seat === seat);
  return spec?.run
    ? { action: 'signup', reason: spec.thoughtReason ?? '上警' }
    : { action: 'no-signup', reason: spec?.thoughtReason ?? '不上警' };
}

function eventsForSeat<K extends 'SHERIFF_SIGNUP' | 'DEGRADED' | 'AI_THOUGHT'>(
  events: readonly EventEnvelope[],
  type: K,
  seat: SeatId,
): EventEnvelope[] {
  return events.filter((e) => e.type === type && (e.payload as GameEventMap[K]).seat === seat);
}

export function expectSignupBatchWithCancelled(input: {
  interruptSeat: SeatId | null;
  gameId: string;
  out: TableView;
  snapshot: ReturnType<InterruptedTable['snapshotOf']>;
  seats: readonly SeatExpectation[];
  expectedDegradation: { consecutive: number; total: number; warned: boolean };
  forbidden: RegExp;
}) {
  const { gameId, out, snapshot, seats, expectedDegradation, forbidden } = input;
  const { record, state, view } = out;

  expect(replay(record.events as never)).toEqual(state);
  expect(state.phase).toBe('DAY_SHERIFF_SPEECH');
  expect(record.events.filter((e) => e.type === 'REJECTED')).toHaveLength(0);
  expect(record.applied.filter((a) => a.type === 'SHERIFF_SIGNUP')).toHaveLength(9);

  const signups = record.events.filter((e) => e.type === 'SHERIFF_SIGNUP');
  expect(signups).toHaveLength(9);
  for (const spec of seats) {
    const matching = eventsForSeat(signups, 'SHERIFF_SIGNUP', spec.seat);
    expect(matching).toHaveLength(1);
    expect(matching[0]?.payload).toEqual({ seat: spec.seat, run: spec.run });
  }
  expect(eventsForSeat(signups, 'SHERIFF_SIGNUP', 2)).toMatchObject([
    { payload: { seat: 2, run: false } },
  ]);

  const calls = callsOf(gameId);
  expect(calls).toHaveLength(seats.reduce((sum, s) => sum + s.calls, 0));
  expect(calls.every((c) => c.seq === 15)).toBe(true);
  for (const spec of seats) {
    const seatCalls = calls.filter((c) => c.seat === spec.seat);
    expect(seatCalls).toHaveLength(spec.calls);
    if (spec.cancelled) {
      const aborted = { seat: spec.seat, seq: 15, selection: 1, attempt: 1, ok: false };
      expect(seatCalls).toMatchObject([{ ...aborted, failure: 'ABORTED', errorCode: 'ABORTED' }]);
    }
  }

  const degradedSpecs = seats.filter((s) => s.degradedReason !== undefined);
  const cancelledSpecs = seats.filter((s) => s.cancelled === true);
  const adoptedSpecs = seats.filter(
    (s) => s.degradedReason === undefined && s.cancelled !== true && s.seat !== input.interruptSeat,
  );
  const faults = record.events.filter((e) => e.type === 'DEGRADED');
  expect(faults).toHaveLength(degradedSpecs.length);
  for (const spec of cancelledSpecs) {
    expect(eventsForSeat(faults, 'DEGRADED', spec.seat)).toHaveLength(0);
  }

  const reports = decisionOutcomeReport(gameId, record);
  expect(reports).toHaveLength(AI_SEATS.length);
  expect(reports.some((r) => r.unknown)).toBe(false);
  for (const spec of seats) {
    const signupEv = eventsForSeat(signups, 'SHERIFF_SIGNUP', spec.seat)[0];
    const report = reports.find((r) => r.seat === spec.seat);
    const expectedFlags = spec.flags ?? [];
    const base = {
      decisionSeq: 15,
      seat: spec.seat,
      phase: 'DAY_SHERIFF_SIGNUP',
      actionType: 'SHERIFF_SIGNUP',
      eventSeq: signupEv?.seq,
      unknown: false,
    };
    if (spec.degradedReason !== undefined) {
      const faultEv = eventsForSeat(faults, 'DEGRADED', spec.seat)[0];
      expect(faultEv).toMatchObject({
        visibleTo: 'public',
        payload: { seat: spec.seat, phase: 'DAY_SHERIFF_SIGNUP', reason: spec.degradedReason },
      });
      expect(report).toMatchObject({
        ...base,
        status: 'degraded',
        reason: spec.degradedReason,
        degradedSeq: faultEv?.seq,
        fallback: true,
      });
    } else if (spec.cancelled) {
      expect(report).toMatchObject({ ...base, status: 'cancelled', fallback: false });
      expect(report?.degradedSeq).toBeUndefined();
      expect(report?.reason).toBeUndefined();
      expect(report?.attempts).toMatchObject([
        { selection: 1, attempt: 1, ok: false, failure: 'ABORTED', errorCode: 'ABORTED' },
      ]);
    } else {
      expect(report).toMatchObject({ ...base, status: 'adopted', fallback: false });
    }
    expect(report?.flags).toEqual(expect.arrayContaining(expectedFlags));
    expect(report?.flags).toHaveLength(expectedFlags.length);
  }

  const thoughts = record.events.filter((e) => e.type === 'AI_THOUGHT');
  expect(thoughts).toHaveLength(adoptedSpecs.length);
  for (const spec of adoptedSpecs) {
    const own = eventsForSeat(thoughts, 'AI_THOUGHT', spec.seat);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      visibleTo: `self:${spec.seat}`,
      payload: {
        seat: spec.seat,
        phase: 'DAY_SHERIFF_SIGNUP',
        decisionAction: 'SHERIFF_SIGNUP',
        detail: spec.run ? '上警' : '不上警',
        reason: spec.thoughtReason,
      },
    });
  }

  expect(degradationStateFor(record, 2, state)).toEqual(expectedDegradation);
  const streamFaults = committedMessages(record, state).filter((m) => m.type === 'degraded');
  expect(streamFaults).toHaveLength(degradedSpecs.length);
  expect(streamFaults).toMatchObject(
    degradedSpecs.map((spec, index) => ({
      seat: spec.seat,
      phase: 'DAY_SHERIFF_SIGNUP',
      reason: spec.degradedReason,
      consecutive: index + 1,
    })),
  );

  const notices = fallbackNotices(view, buildEventTimes(view), null);
  expect(notices).toHaveLength(degradedSpecs.length);
  expect(notices.some((n) => n.summary.includes('等待超时'))).toBe(false);
  expect(notices.some((n) => n.detail.includes('等待超时'))).toBe(false);
  for (const spec of cancelledSpecs) {
    expect(notices.some((n) => n.summary.includes(`${spec.seat} 号`))).toBe(false);
    expect(snapshot.timeline.some((t) => t.degradation?.seat === spec.seat)).toBe(false);
    expect(snapshot.thoughts.some((t) => t.seat === spec.seat)).toBe(false);
  }
  expect(snapshot.degraded).toEqual(faults.map((e) => e.seq));
  expect(snapshot.thoughts).toHaveLength(adoptedSpecs.length);
  expect(snapshot.thoughts.some((t) => t.seat === input.interruptSeat)).toBe(false);
  for (const spec of degradedSpecs) {
    const reason = spec.degradedReason;
    if (reason === undefined) continue;
    const label = DEGRADATION_REASON_LABELS[reason];
    const faultEv = eventsForSeat(faults, 'DEGRADED', spec.seat)[0];
    const notice = notices.find((n) => n.seq === faultEv?.seq);
    expect(notice?.speech).toBe(false);
    expect(notice?.summary).toContain(label);
    expect(notice?.summary).toContain('系统按规则不上警');
    expect(notice?.detail).toContain(label);
    const entry = snapshot.timeline.find((t) => t.seq === faultEv?.seq);
    expect(entry?.degradation).toMatchObject({
      seat: spec.seat,
      phase: 'DAY_SHERIFF_SIGNUP',
      action: 'action',
      reason,
      reasonLabel: label,
    });
  }
  expect(JSON.stringify(snapshot)).not.toMatch(forbidden);
}

function isGameRecord(value: unknown): value is GameRecord {
  if (typeof value !== 'object' || value === null) return false;
  if (!('gameId' in value) || typeof value.gameId !== 'string') return false;
  return 'events' in value && Array.isArray(value.events);
}

export interface StoreSetCrash {
  readonly error: Error;
  readonly hits: () => number;
  readonly committedKey: () => string | undefined;
  readonly committedSeq: () => number | undefined;
}

/** 在底层 MetaStore.set 真实落盘之后、返回之前抛一次异常，原样保留 key 与 value。 */
export class CrashAfterSetStore implements MetaStore {
  private readonly inner = new InMemoryMetaStore();
  private armed:
    { gameKey: string; match: (record: GameRecord) => boolean; error: Error } | undefined;
  private hitCount = 0;
  private writtenKey: string | undefined;
  private writtenSeq: number | undefined;

  arm(gameId: string, match: (record: GameRecord) => boolean, message: string): StoreSetCrash {
    const error = new Error(message);
    this.armed = { gameKey: `game:${gameId}`, match, error };
    return {
      error,
      hits: () => this.hitCount,
      committedKey: () => this.writtenKey,
      committedSeq: () => this.writtenSeq,
    };
  }

  get<T>(key: string): Promise<T | undefined> {
    return this.inner.get<T>(key);
  }
  async set<T>(key: string, value: T): Promise<void> {
    await this.inner.set(key, value);
    const target = this.armed;
    if (!target || key !== target.gameKey || !isGameRecord(value) || !target.match(value)) return;
    this.armed = undefined;
    this.hitCount += 1;
    this.writtenKey = key;
    this.writtenSeq = value.events.at(-1)?.seq;
    throw target.error;
  }
  delete(key: string): Promise<void> {
    return this.inner.delete(key);
  }
  keys(prefix: string): Promise<string[]> {
    return this.inner.keys(prefix);
  }
}

/** 种子 3、玩家 2 推进到 DAY_SHERIFF_SIGNUP（版本 15），注入可触发写后异常的 MetaStore。 */
export async function setupStoreCrashSignupTable(makeDeciderFn: (gameId: string) => Decider) {
  vi.stubEnv('HOWL_SHERIFF_SIGNUP_MS', '120000');
  const store = new CrashAfterSetStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const makeDecider = vi.fn((id: string) => makeDeciderFn(id));
  const loop = new GameLoop({ registry, channels, makeDecider, maxSteps: 1 });
  const app = buildApp({ store, bus, channels, loop, logger: false });
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat: 2 },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<{ gameId: string }>();
  const cookie = String(created.headers['set-cookie']).split(';')[0] ?? '';
  const headers = { cookie };
  const session = await registry.getSession(cookie.split('=')[1] ?? '');
  const load = async () => {
    const cur = await registry.getGame(gameId);
    if (!cur) throw new Error('对局丢失');
    return cur;
  };
  if (!session) throw new Error('会话丢失');
  const apply = async (action: Action) => {
    const cur = await load();
    const res = await registry.submit(session, cur, action, registry.stateOf(cur).seq);
    if (!res.ok) throw new Error(res.code);
  };
  const seats = registry.stateOf(await load()).seats;
  const wolves = seats.filter((seat) => seat.role === 'wolf');
  for (const { seat } of wolves) await apply({ type: 'WOLF_READY', seat, ts: Date.now() });
  for (const { seat } of wolves) {
    await apply({ type: 'WOLF_VOTE', seat, target: 'abstain', ts: Date.now() });
  }
  const seer = seats.find((seat) => seat.role === 'seer');
  const witch = seats.find((seat) => seat.role === 'witch');
  if (!seer || !witch) throw new Error('缺少神职');
  await apply({ type: 'SEER_CHECK', seat: seer.seat, target: 1, ts: Date.now() });
  await apply({ type: 'WITCH_ACT', seat: witch.seat, potion: 'none', ts: Date.now() });
  expect(registry.stateOf(await load())).toMatchObject({ phase: 'DAY_SHERIFF_SIGNUP', seq: 15 });

  const url = `/api/games/${gameId}`;
  const post = async (suffix: string, status: number, payload?: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'POST',
      url: `${url}${suffix}`,
      headers,
      ...(payload === undefined ? {} : { payload }),
    });
    expect(res.statusCode).toBe(status);
  };
  const readState = async (): Promise<TableView> => {
    const current = await load();
    const viewRes = await app.inject({ method: 'GET', url, headers });
    expect(viewRes.statusCode).toBe(200);
    const { version, view } = viewRes.json<{ version: number; view: ProjectedContext }>();
    const state = registry.stateOf(current);
    expect(version).toBe(state.seq);
    return { record: current, state, view };
  };
  const play = async (expectStopped = true): Promise<TableView> => {
    await post('/play', 202);
    await vi.advanceTimersByTimeAsync(0);
    if (expectStopped) expect(loop.isRunning(gameId)).toBe(false);
    return readState();
  };
  const submitPlayerAction = async (action: Action): Promise<TableView> => {
    await post('/actions', 200, { expectedVersion: registry.stateOf(await load()).seq, action });
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.isRunning(gameId)).toBe(false);
    return readState();
  };
  const snapshotOf = (current: GameRecord, state: ReturnType<GameRegistry['stateOf']>) =>
    buildReplaySnapshot(state, current.events, {
      gameId,
      seed: 3,
      finishedAt: Date.now(),
      playerSeat: 2,
    });

  return {
    app,
    store,
    gameId,
    makeDecider,
    consoleError,
    play,
    markTurnReady: () => post('/turn', 200, { status: 'ready' }),
    submitPlayerAction,
    snapshotOf,
  };
}

export function expectStoreCrashLogged(
  ctx: Awaited<ReturnType<typeof setupStoreCrashSignupTable>>,
  crash: StoreSetCrash,
): void {
  expect(crash.hits()).toBe(1);
  expect(crash.committedKey()).toBe(`game:${ctx.gameId}`);
  expect(ctx.consoleError).toHaveBeenCalledTimes(1);
  expect(ctx.consoleError).toHaveBeenCalledWith('[game-loop] 推进失败', ctx.gameId, crash.error);
}
