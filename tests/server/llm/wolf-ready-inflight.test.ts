import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectedContext } from '@shared/project';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { decisionAgent, sdkResponse } from './interrupted-table';
import type { WolfFinalHarness } from './wolf-final-fixture';
import * as f from './wolf-ready-reentry-fixture';

type View = { version: number; view: ProjectedContext };
const FINAL = { action: 'chat', speech: '最终定刀五', reason: '确认首夜目标' } as const;
const ATTEMPT = { attempt: 1, selection: 1, ok: true, latencyMs: 200 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(f.FIXED_START);
  vi.stubEnv(API_KEY_ENV, 'local-test');
  ['HOWL_DIAGNOSTICS', 'HOWL_FAKE_AI'].forEach((k) => vi.stubEnv(k, '0'));
  vi.stubEnv('LLM_TIMEOUT_MS', String(f.MODEL_TIMEOUT_MS));
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(f.WOLF_CHAT_MS));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

it.each([3999, 4000, 4001])('CR-032 · 准备与终议交叠 %i ms 再进', async (resumeMs) => {
  const expired = resumeMs >= f.MODEL_TIMEOUT_MS;
  const [store, bus] = [new InMemoryMetaStore(), new StreamBus()];
  const [registry, channels] = [new GameRegistry(store), new ChannelRegistry(bus)];
  const stop = new Error('最终意见提交前中断');
  let [crashHits, finalStarted, resumed] = [0, 0, false];
  const makeDecider = (id: string) =>
    decisionAgent(id, ({ ctx, instruction }, init) => {
      if (ctx.self.seat !== f.ACTOR_SEAT)
        return { action: 'ready', reason: instruction ? '8号最终准备' : '暂不发言' };
      if (!instruction)
        return ctx.privateEvents.some((e) => e.type === 'WOLF_CHAT_POSTED')
          ? { action: 'chat', speech: f.FOLLOWUP_SPEECH, reason: f.FOLLOWUP_REASON }
          : { action: 'chat', speech: f.OPENING_SPEECH, reason: f.OPENING_REASON };
      if (resumed || finalStarted > 0)
        return { action: 'chat', speech: f.FORBIDDEN_SPEECH, reason: f.FORBIDDEN_REASON };
      finalStarted += 1;
      if (init?.signal?.aborted) return Promise.reject(init.signal.reason);
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(sdkResponse(JSON.stringify(FINAL), init)), 200);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason);
        });
      });
    });
  const loop = new GameLoop({ registry, channels, maxSteps: 1, makeDecider });
  const app = buildApp({ store, bus, channels, loop, logger: false });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const submit = registry.submit.bind(registry);
  const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
    if (args[2].type !== 'WOLF_CHAT' || args[2].seat !== 4 || args[2].text !== FINAL.speech)
      return submit(...args);
    spy.mockRestore();
    crashHits += 1;
    throw stop;
  });
  try {
    const init = { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat: f.PLAYER_SEAT };
    const created = await app.inject({ method: 'POST', url: '/api/games', payload: init });
    expect(created.statusCode).toBe(201);
    const { gameId } = created.json<{ gameId: string }>();
    const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] ?? '' };
    const url = `/api/games/${gameId}`;
    const rec = async () => (await registry.getGame(gameId)) as GameRecord;
    const post = async (path: string, code: number, payload?: object) => {
      const body = payload ? { payload } : {};
      const res = await app.inject({ method: 'POST', url: `${url}${path}`, headers, ...body });
      expect(res.statusCode).toBe(code);
      await vi.advanceTimersByTimeAsync(0);
    };
    const act = async (action: object) =>
      post('/actions', 200, { expectedVersion: registry.stateOf(await rec()).seq, action });
    await post('/turn', 200, { status: 'ready' });
    await post('/play', 202);
    await act({ type: 'WOLF_CHAT', seat: 1, text: f.FIRST_PLAYER_CHAT, ts: Date.now() });
    expect(callsOf(gameId).map((c) => c.seat)).toEqual([4, 8, 4, 8]);
    await vi.advanceTimersByTimeAsync(f.QUIET_WAIT_MS);
    const endTs = f.FIXED_START + f.QUIET_WAIT_MS + resumeMs;
    expect([finalStarted, callsOf(gameId).length]).toEqual([1, 4]);
    await vi.advanceTimersByTimeAsync(100);
    await act({ type: 'WOLF_READY', seat: 1, ts: Date.now() });
    expect(callsOf(gameId)).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(100);
    expect([crashHits, loop.isRunning(gameId)]).toEqual([1, false]);
    expect(errorSpy).toHaveBeenCalledWith('[game-loop] 推进失败', gameId, stop);
    expect(callsOf(gameId).map((c) => c.seat)).toEqual([4, 8, 4, 8, 4]);

    await vi.advanceTimersByTimeAsync(resumeMs - 200);
    resumed = true;
    await post('/play', 202);
    const calls = callsOf(gameId);
    const record = await rec();
    const ofType = (type: string) => record.events.filter((e) => e.type === type);
    const readies = ofType('WOLF_READY_MARKED');
    const actorReady = readies.find((e) => (e.payload as { seat: number }).seat === 4);
    expect([loop.isRunning(gameId), finalStarted, crashHits]).toEqual([false, 1, 1]);
    expect([registry.stateOf(record).phase, readies.length]).toEqual(['NIGHT_WOLVES', 3]);
    expect(ofType('REJECTED')).toEqual([]);
    expect(calls.map((c) => c.seat)).toEqual([4, 8, 4, 8, 4, 8]);
    expect(calls[4]).toMatchObject({ seat: 4, seq: 6, ...ATTEMPT });
    expect(actorReady).toMatchObject({ ts: endTs, payload: { seat: 4 } });
    const chats = ofType('WOLF_CHAT_POSTED');
    const base = [f.OPENING_SPEECH, f.FIRST_PLAYER_CHAT, f.FOLLOWUP_SPEECH];
    expect(chats.map((e) => (e.payload as { text: string }).text)).toEqual(
      expired ? base : [...base, FINAL.speech],
    );
    const reasons = ofType('AI_THOUGHT')
      .filter((e) => (e.payload as { seat: number }).seat === 4)
      .map((e) => (e.payload as { reason: string }).reason);
    const baseR = [f.OPENING_REASON, f.FOLLOWUP_REASON];
    expect(reasons).toEqual(expired ? baseR : [...baseR, FINAL.reason]);
    const faults = ofType('DEGRADED');
    const rows = decisionOutcomeReport(gameId, record).filter((r) => r.seat === 4);
    const baseRow = { decisionSeq: 6, seat: 4, fallback: expired, unknown: false };
    const actionRow = expired
      ? { status: 'degraded', reason: 'timeout', actionType: 'WOLF_READY', flags: ['fallback'] }
      : { status: 'adopted', actionType: 'WOLF_CHAT', eventSeq: chats.at(-1)?.seq };
    const seqRow = expired ? { eventSeq: actorReady?.seq, degradedSeq: faults[0]?.seq } : {};
    expect([rows.length, rows.some((r) => r.unknown)]).toEqual([3, false]);
    expect(rows[2]).toMatchObject({ ...baseRow, ...actionRow, ...seqRow, attempts: [ATTEMPT] });
    if (expired) {
      expect(faults).toMatchObject([{ visibleTo: 'wolves', ts: endTs }]);
      const view = async () => (await app.inject({ method: 'GET', url, headers })).json<View>();
      const h = { registry, gameId, getView: view } as WolfFinalHarness;
      await f.assertAuthorizedFaultViews(h, record, { faultSeq: faults[0]?.seq, totalCalls: 6 });
    } else {
      expect(faults).toEqual([]);
      expect(chats.at(-1)).toMatchObject({ ts: endTs, payload: { seat: 4 } });
    }
  } finally {
    await app.close();
  }
});
