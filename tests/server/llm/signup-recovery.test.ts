import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import type { Decider } from '@server/ai/agent';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';

import {
  crashAfterSubmit,
  decisionAgent,
  expectCrashLogged,
  sdkResponse,
  setupInterruptedTable,
} from './interrupted-table';
import {
  AI_SEATS,
  adopted,
  cancelledSpec,
  degradedSpec,
  expectSignupBatchWithCancelled,
  expectStoreCrashLogged,
  setupStoreCrashSignupTable,
  signupReply,
  type SeatExpectation,
} from './signup-recovery-fixture';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const cancelledTailSpecs: readonly SeatExpectation[] = [
  adopted(1, true),
  ...[3, 4, 5, 6].map((seat) => adopted(seat as SeatId)),
  degradedSpec(7, 'retry-fallback', ['mapping-rejected', 'fallback']),
  degradedSpec(8, 'invalid-format', ['fallback']),
  cancelledSpec(9),
];

const FORBIDDEN = /非法映射|不应采用的隐藏推理|不应触发的9号重问|不应触发的二次重问/;

function createCancelledSignupDecider(specs: readonly SeatExpectation[]) {
  const seat9Controller = new AbortController();
  let abortCount = 0;
  let fetchCount = 0;
  let sdkSignalAborted = false;

  const makeDecider = (gameId: string): Decider => {
    const agent = decisionAgent(gameId, ({ ctx: projected, selection }, init) => {
      const seat = projected.self.seat;
      if (seat === 9) {
        fetchCount += 1;
        if (fetchCount > 1) return { action: 'signup', reason: '不应触发的9号重问' };
        return new Promise<Response>((_, reject) => {
          const onAbort = () => {
            sdkSignalAborted = true;
            reject(init?.signal?.reason ?? seat9Controller.signal.reason);
          };
          init?.signal?.addEventListener('abort', onAbort, { once: true });
          abortCount += 1;
          seat9Controller.abort(new DOMException('主动取消9号上警请求', 'AbortError'));
          if (!sdkSignalAborted && init?.signal === undefined) {
            reject(seat9Controller.signal.reason);
          }
        });
      }
      if (seat === 7) return { action: 'kill', target: 3, reason: `非法映射-${selection}` };
      if (seat === 8) return sdkResponse('{bad-json', init);
      return signupReply(specs, seat);
    });

    return (args) => {
      if (args.seat !== 9 || seat9Controller.signal.aborted) return agent(args);
      const signal = args.signal
        ? AbortSignal.any([args.signal, seat9Controller.signal])
        : seat9Controller.signal;
      return agent({ ...args, signal });
    };
  };

  return {
    makeDecider,
    probe: {
      abortCount: () => abortCount,
      fetchCount: () => fetchCount,
      signalAborted: () => seat9Controller.signal.aborted,
      sdkSignalAborted: () => sdkSignalAborted,
    },
  };
}

function hasSignupFor(events: readonly { type: string; payload: unknown }[], seat: SeatId) {
  return events.some(
    (e) =>
      e.type === 'SHERIFF_SIGNUP' && (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === seat,
  );
}

describe('CR-032 · 上警并行行动 9 号主动取消在 8 号写后中断恢复（种子 3、玩家 2）', () => {
  it.each([
    { label: '正常对照', resumeMs: null as number | null },
    { label: '10ms 再进', resumeMs: 10 },
    { label: '3999ms 再进', resumeMs: 3_999 },
    { label: '4000ms 再进', resumeMs: 4_000 },
    { label: '4001ms 再进', resumeMs: 4_001 },
  ])('7、8 号两次非法决定 + 9 号主动取消 · $label，不算第三次超时', async ({ resumeMs }) => {
    const interrupt = resumeMs !== null;
    const { makeDecider, probe } = createCancelledSignupDecider(cancelledTailSpecs);
    const ctx = await setupInterruptedTable({
      phase: 'DAY_SHERIFF_SIGNUP',
      playerSeat: 2,
      maxSteps: 1,
      makeDecider,
    });
    try {
      await ctx.markTurnReady();
      const crash = interrupt
        ? crashAfterSubmit(
            ctx.registry,
            (action) => action.type === 'SHERIFF_SIGNUP' && action.seat === 8,
            '8 号上警写入后中断',
          )
        : undefined;

      if (interrupt && crash !== undefined) {
        const mid = await ctx.play(0, true);
        expectCrashLogged(ctx, crash);
        const committed8 = mid.record.events.find(
          (e) =>
            e.type === 'SHERIFF_SIGNUP' && (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === 8,
        );
        expect(committed8).toBeDefined();
        expect(crash.committedEventSeq()).toBe(committed8?.seq);
        expect(crash.committedVersion()).toBe(committed8?.seq);
        expect(crash.passedOptions()).toEqual({
          settlement: {
            origin: { seq: 15, mappingRejected: false, engineRejected: false, reselected: false },
            status: 'degraded',
            flags: ['fallback'],
            reason: 'invalid-format',
          },
        });
        expect(mid.state.phase).toBe('DAY_SHERIFF_SIGNUP');
        expect(mid.state.sheriffSignups?.some((entry) => entry.seat === 8)).toBe(true);
        expect(mid.state.sheriffSignups?.some((entry) => entry.seat === 9)).toBe(false);
        expect(probe.abortCount()).toBe(1);
        expect(probe.fetchCount()).toBe(1);
        expect(probe.signalAborted()).toBe(true);
        expect(probe.sdkSignalAborted()).toBe(true);
        expect(callsOf(ctx.gameId).filter((c) => c.seat === 9)).toMatchObject([
          { seat: 9, seq: 15, selection: 1, attempt: 1, ok: false, failure: 'ABORTED' },
        ]);

        await vi.advanceTimersByTimeAsync(resumeMs);
        if (resumeMs >= 4_000) vi.stubEnv('LLM_TIMEOUT_MS', '30000');
        await ctx.play(0, false);
      } else {
        await ctx.play(0, false);
      }

      const out = await ctx.submitPlayerAction({
        type: 'SHERIFF_SIGNUP',
        seat: 2,
        run: false,
        ts: Date.now(),
      });
      expect(ctx.makeDecider).toHaveBeenCalledTimes(interrupt ? 2 : 1);
      expect(ctx.consoleError).toHaveBeenCalledTimes(interrupt ? 1 : 0);
      expect(probe.abortCount()).toBe(1);
      expect(probe.fetchCount()).toBe(1);
      expect(probe.signalAborted()).toBe(true);
      expect(probe.sdkSignalAborted()).toBe(true);

      expectSignupBatchWithCancelled({
        interruptSeat: interrupt ? 8 : null,
        gameId: ctx.gameId,
        out,
        snapshot: ctx.snapshotOf(out.record, out.state),
        seats: cancelledTailSpecs,
        expectedDegradation: { consecutive: 2, total: 2, warned: false },
        forbidden: FORBIDDEN,
      });
    } finally {
      await ctx.app.close();
    }
  });
});

describe('CR-032 · 下层存储 set 已写但未返回时上警其他席位不会重问（种子 3、玩家 2）', () => {
  it('1 号上警在 store.set 已写未返回时中断，10ms 再进 3-9 号沿用原决定不重问', async () => {
    const allAdoptedSpecs: readonly SeatExpectation[] = AI_SEATS.map((seat) =>
      adopted(seat, seat === 1 || seat === 5),
    );
    const seen = new Map<SeatId, number>();
    const ctx = await setupStoreCrashSignupTable((gameId) =>
      decisionAgent(gameId, ({ ctx: projected }) => {
        const seat = projected.self.seat;
        const count = (seen.get(seat) ?? 0) + 1;
        seen.set(seat, count);
        if (count > 1) return { action: 'signup', reason: '不应触发的二次重问' };
        return signupReply(allAdoptedSpecs, seat);
      }),
    );

    try {
      await ctx.markTurnReady();
      const crash = ctx.store.arm(
        ctx.gameId,
        (record) => hasSignupFor(record.events, 1),
        '1 号上警在 store.set 写后未返回',
      );

      const mid = await ctx.play(true);
      expectStoreCrashLogged(ctx, crash);
      const committed1 = mid.record.events.find(
        (e) =>
          e.type === 'SHERIFF_SIGNUP' && (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === 1,
      );
      expect(committed1).toBeDefined();
      expect(crash.committedSeq()).toBe(committed1?.seq);
      expect(mid.state.phase).toBe('DAY_SHERIFF_SIGNUP');
      expect(mid.state.sheriffSignups).toEqual([{ seat: 1, run: true }]);
      expect(callsOf(ctx.gameId)).toHaveLength(AI_SEATS.length);

      await vi.advanceTimersByTimeAsync(10);
      await ctx.play(false);
      const out = await ctx.submitPlayerAction({
        type: 'SHERIFF_SIGNUP',
        seat: 2,
        run: false,
        ts: Date.now(),
      });

      expect(ctx.makeDecider).toHaveBeenCalledTimes(2);
      expect(ctx.consoleError).toHaveBeenCalledTimes(1);
      for (const seat of AI_SEATS) expect(seen.get(seat)).toBe(1);
      expectSignupBatchWithCancelled({
        interruptSeat: 1,
        gameId: ctx.gameId,
        out,
        snapshot: ctx.snapshotOf(out.record, out.state),
        seats: allAdoptedSpecs,
        expectedDegradation: { consecutive: 0, total: 0, warned: false },
        forbidden: FORBIDDEN,
      });
    } finally {
      await ctx.app.close();
    }
  });

  it('8 号上警在 store.set 已写未返回时中断，4000ms 再进 9 号不重问且不改报超时', async () => {
    const { makeDecider, probe } = createCancelledSignupDecider(cancelledTailSpecs);
    const ctx = await setupStoreCrashSignupTable(makeDecider);

    try {
      await ctx.markTurnReady();
      const crash = ctx.store.arm(
        ctx.gameId,
        (record) => hasSignupFor(record.events, 8),
        '8 号上警在 store.set 写后未返回',
      );

      const mid = await ctx.play(true);
      expectStoreCrashLogged(ctx, crash);
      const fault8 = mid.record.events.find(
        (e) => e.type === 'DEGRADED' && (e.payload as GameEventMap['DEGRADED']).seat === 8,
      );
      expect(fault8).toBeDefined();
      expect(crash.committedSeq()).toBe(fault8?.seq);
      expect(mid.state.sheriffSignups?.some((entry) => entry.seat === 8)).toBe(true);
      expect(mid.state.sheriffSignups?.some((entry) => entry.seat === 9)).toBe(false);
      expect(probe.abortCount()).toBe(1);
      expect(probe.fetchCount()).toBe(1);
      expect(probe.sdkSignalAborted()).toBe(true);

      await vi.advanceTimersByTimeAsync(4_000);
      vi.stubEnv('LLM_TIMEOUT_MS', '30000');
      await ctx.play(false);
      const out = await ctx.submitPlayerAction({
        type: 'SHERIFF_SIGNUP',
        seat: 2,
        run: false,
        ts: Date.now(),
      });

      expect(ctx.makeDecider).toHaveBeenCalledTimes(2);
      expect(ctx.consoleError).toHaveBeenCalledTimes(1);
      expect(probe.abortCount()).toBe(1);
      expect(probe.fetchCount()).toBe(1);
      expectSignupBatchWithCancelled({
        interruptSeat: 8,
        gameId: ctx.gameId,
        out,
        snapshot: ctx.snapshotOf(out.record, out.state),
        seats: cancelledTailSpecs,
        expectedDegradation: { consecutive: 2, total: 2, warned: false },
        forbidden: FORBIDDEN,
      });
    } finally {
      await ctx.app.close();
    }
  });
});
