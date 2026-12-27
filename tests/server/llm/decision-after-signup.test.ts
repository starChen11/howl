import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEGRADATION_REASON_LABELS, type DegradationReason } from '@shared/degradation';
import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import type { Decider } from '@server/ai/agent';
import {
  decisionOutcomeReport,
  degradationStateFor,
  type DecisionOutcomeFlag,
} from '@server/ai/decision-outcome';
import { API_KEY_ENV } from '@server/llm/config';
import type { Decision } from '@server/llm/schema';
import { callsOf, resetUsage } from '@server/llm/usage';
import { committedMessages } from '@server/stream/committed';

import {
  crashAfterSubmit,
  decisionAgent,
  expectCrashLogged,
  sdkResponse,
  setupInterruptedTable,
  type InterruptedTable,
  type TableView,
} from './interrupted-table';

const AI_SEATS: readonly SeatId[] = [1, 3, 4, 5, 6, 7, 8, 9];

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

interface SeatExpectation {
  seat: SeatId;
  run: boolean;
  calls: number;
  degradedReason?: DegradationReason;
  flags?: DecisionOutcomeFlag[];
  thoughtReason?: string;
}

const adopted = (seat: SeatId, run = false): SeatExpectation => ({
  seat,
  run,
  calls: 1,
  thoughtReason: `${seat}号${run ? '上警' : '不上警'}理由`,
});

const degradedSpec = (
  seat: SeatId,
  degradedReason: DegradationReason,
  flags: DecisionOutcomeFlag[],
): SeatExpectation => ({ seat, run: false, calls: 2, degradedReason, flags });

function signupReply(specs: readonly SeatExpectation[], seat: SeatId): Decision {
  const spec = specs.find((item) => item.seat === seat);
  return spec?.run
    ? { action: 'signup', reason: spec.thoughtReason ?? '上警' }
    : { action: 'no-signup', reason: spec?.thoughtReason ?? '不上警' };
}

function expectSignupBatch(input: {
  interruptSeat: SeatId | null;
  gameId: string;
  out: TableView;
  snapshot: ReturnType<InterruptedTable['snapshotOf']>;
  seats: readonly SeatExpectation[];
  expectedRejected: number;
  expectedDegradation: { consecutive: number; total: number; warned: boolean };
  forbidden: RegExp;
}) {
  const { gameId, out, snapshot, seats, expectedRejected, expectedDegradation, forbidden } = input;
  const { record, state, view } = out;

  expect(replay(record.events as never)).toEqual(state);
  expect(state.phase).toBe('DAY_SHERIFF_SPEECH');
  expect(record.events.filter((e) => e.type === 'REJECTED')).toHaveLength(expectedRejected);
  expect(record.applied.filter((a) => a.type === 'SHERIFF_SIGNUP')).toHaveLength(9);

  const signups = record.events.filter((e) => e.type === 'SHERIFF_SIGNUP');
  expect(signups).toHaveLength(9);
  for (const spec of seats) {
    const matching = signups.filter(
      (e) => (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === spec.seat,
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]?.payload).toEqual({ seat: spec.seat, run: spec.run });
  }
  expect(
    signups.filter((e) => (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === 2),
  ).toMatchObject([{ payload: { seat: 2, run: false } }]);

  const calls = callsOf(gameId);
  expect(calls).toHaveLength(seats.reduce((sum, s) => sum + s.calls, 0));
  expect(calls.every((c) => c.seq === 15)).toBe(true);
  for (const spec of seats) {
    expect(calls.filter((c) => c.seat === spec.seat)).toHaveLength(spec.calls);
  }

  const degradedSpecs = seats.filter((s) => s.degradedReason !== undefined);
  // 成功决定已生效。中断在独立理由写入前时，不能为这一席补写理由。
  const adoptedSpecs = seats.filter(
    (s) => s.degradedReason === undefined && s.seat !== input.interruptSeat,
  );
  const faults = record.events.filter((e) => e.type === 'DEGRADED');
  expect(faults).toHaveLength(degradedSpecs.length);

  const reports = decisionOutcomeReport(gameId, record);
  expect(reports).toHaveLength(AI_SEATS.length);
  expect(reports.some((r) => r.unknown)).toBe(false);

  for (const spec of seats) {
    const signupEv = signups.find(
      (e) => (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === spec.seat,
    );
    const report = reports.find((r) => r.seat === spec.seat);
    const expectedFlags = spec.flags ?? [];
    if (spec.degradedReason !== undefined) {
      const faultEv = faults.find(
        (e) => (e.payload as GameEventMap['DEGRADED']).seat === spec.seat,
      );
      expect(faultEv).toMatchObject({
        visibleTo: 'public',
        payload: { seat: spec.seat, phase: 'DAY_SHERIFF_SIGNUP', reason: spec.degradedReason },
      });
      const faultPayload = faultEv?.payload as GameEventMap['DEGRADED'] | undefined;
      expect(faultPayload?.fallbackText).toBeUndefined();
      expect(faultPayload?.speechSeq).toBeUndefined();
      expect(report).toMatchObject({
        decisionSeq: 15,
        seat: spec.seat,
        phase: 'DAY_SHERIFF_SIGNUP',
        status: 'degraded',
        reason: spec.degradedReason,
        actionType: 'SHERIFF_SIGNUP',
        eventSeq: signupEv?.seq,
        degradedSeq: faultEv?.seq,
        fallback: true,
        unknown: false,
      });
    } else {
      expect(report).toMatchObject({
        decisionSeq: 15,
        seat: spec.seat,
        phase: 'DAY_SHERIFF_SIGNUP',
        status: 'adopted',
        actionType: 'SHERIFF_SIGNUP',
        eventSeq: signupEv?.seq,
        fallback: false,
        unknown: false,
      });
    }
    expect(report?.flags).toEqual(expect.arrayContaining(expectedFlags));
    expect(report?.flags).toHaveLength(expectedFlags.length);
  }

  const thoughts = record.events.filter((e) => e.type === 'AI_THOUGHT');
  expect(thoughts).toHaveLength(adoptedSpecs.length);
  for (const spec of adoptedSpecs) {
    const own = thoughts.filter(
      (e) => (e.payload as GameEventMap['AI_THOUGHT']).seat === spec.seat,
    );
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
  expect(snapshot.degraded).toEqual(faults.map((e) => e.seq));
  expect(snapshot.thoughts).toHaveLength(adoptedSpecs.length);
  expect(snapshot.thoughts.some((t) => t.seat === input.interruptSeat)).toBe(false);
  for (const spec of degradedSpecs) {
    const reason = spec.degradedReason;
    if (reason === undefined) continue;
    const label = DEGRADATION_REASON_LABELS[reason];
    const faultEv = faults.find((e) => (e.payload as GameEventMap['DEGRADED']).seat === spec.seat);
    const notice = notices.find((n) => n.seq === faultEv?.seq);
    expect(notice?.speech).toBe(false);
    expect(notice?.summary).toContain(label);
    expect(notice?.summary).toContain('系统按规则不上警');
    expect(notice?.summary).not.toContain('系统代发');
    expect(notice?.detail).toContain(label);
    const entry = snapshot.timeline.find((t) => t.seq === faultEv?.seq);
    expect(entry?.degradation).toMatchObject({
      seat: spec.seat,
      phase: 'DAY_SHERIFF_SIGNUP',
      action: 'action',
      reason,
      reasonLabel: label,
    });
    expect(entry?.degradation?.source).toBeUndefined();
    expect(entry?.degradation?.speechSeq).toBeUndefined();
    expect(entry?.degradation?.fallbackText).toBeUndefined();
  }
  expect(JSON.stringify(snapshot)).not.toMatch(forbidden);
}

async function runSignupCase(input: {
  interruptSeat: SeatId | null;
  resumeMs: number | null;
  seats: readonly SeatExpectation[];
  expectedRejected: number;
  expectedDegradation: { consecutive: number; total: number; warned: boolean };
  forbidden: RegExp;
  makeDecider: (gameId: string) => Decider;
}) {
  const { interruptSeat, resumeMs } = input;
  const interrupt = interruptSeat !== null;
  const ctx = await setupInterruptedTable({
    phase: 'DAY_SHERIFF_SIGNUP',
    playerSeat: 2,
    maxSteps: 1,
    makeDecider: input.makeDecider,
  });
  try {
    await ctx.markTurnReady();
    const crash = interrupt
      ? crashAfterSubmit(
          ctx.registry,
          (action) => action.type === 'SHERIFF_SIGNUP' && action.seat === interruptSeat,
          `${interruptSeat} 号上警写入后中断`,
        )
      : undefined;
    if (crash !== undefined) {
      const mid = await ctx.play(0, true);
      expectCrashLogged(ctx, crash);
      const committed = mid.record.events.find(
        (e) =>
          e.type === 'SHERIFF_SIGNUP' &&
          (e.payload as GameEventMap['SHERIFF_SIGNUP']).seat === interruptSeat,
      );
      expect(committed).toBeDefined();
      expect(crash.committedEventSeq()).toBe(committed?.seq);
      expect(mid.state.phase).toBe('DAY_SHERIFF_SIGNUP');
      expect(mid.state.sheriffSignups?.some((entry) => entry.seat === interruptSeat)).toBe(true);
      const waitMs = resumeMs ?? 0;
      if (waitMs > 0) await vi.advanceTimersByTimeAsync(waitMs);
      if (waitMs >= 4_000) vi.stubEnv('LLM_TIMEOUT_MS', '30000');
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
    expectSignupBatch({
      interruptSeat,
      gameId: ctx.gameId,
      out,
      snapshot: ctx.snapshotOf(out.record, out.state),
      seats: input.seats,
      expectedRejected: input.expectedRejected,
      expectedDegradation: input.expectedDegradation,
      forbidden: input.forbidden,
    });
  } finally {
    await ctx.app.close();
  }
}

describe('CR-032 · 批量上警连续三次默认动作在 submit 后中断（种子 3、玩家 2）', () => {
  const headThreeSpecs: readonly SeatExpectation[] = [
    degradedSpec(1, 'retry-fallback', ['mapping-rejected', 'fallback']),
    degradedSpec(3, 'invalid-format', ['fallback']),
    degradedSpec(4, 'retry-fallback', ['mapping-rejected', 'fallback']),
    adopted(5, true),
    ...[6, 7, 8, 9].map((seat) => adopted(seat as SeatId)),
  ];

  it.each([
    { label: '正常对照', interruptSeat: null as SeatId | null, resumeMs: null as number | null },
    { label: '第 1 次默认（1 号）写后中断', interruptSeat: 1 as SeatId, resumeMs: 100 },
    { label: '第 3 次默认（4 号）写后中断', interruptSeat: 4 as SeatId, resumeMs: 100 },
    { label: '正常成功席（5 号）写后中断', interruptSeat: 5 as SeatId, resumeMs: 100 },
  ])('前 3 席连续默认动作 · $label', async ({ interruptSeat, resumeMs }) => {
    await runSignupCase({
      interruptSeat,
      resumeMs,
      seats: headThreeSpecs,
      expectedRejected: 0,
      expectedDegradation: { consecutive: 0, total: 3, warned: true },
      forbidden: /非法映射|不应采用的隐藏推理/,
      makeDecider: (gameId) =>
        decisionAgent(gameId, ({ ctx: projected, selection }, init) => {
          const seat = projected.self.seat;
          if (seat === 1 || seat === 4) {
            return { action: 'kill', target: 5, reason: `非法映射-${seat}-${selection}` };
          }
          if (seat === 3) return sdkResponse('{bad-json', init);
          return signupReply(headThreeSpecs, seat);
        }),
    });
  });

  const tailThreeSpecs: readonly SeatExpectation[] = [
    adopted(1, true),
    ...[3, 4, 5, 6].map((seat) => adopted(seat as SeatId)),
    degradedSpec(7, 'retry-fallback', ['mapping-rejected', 'fallback']),
    degradedSpec(8, 'invalid-format', ['fallback']),
    degradedSpec(9, 'retry-fallback', ['engine-rejected', 'reselect', 'fallback']),
  ];

  it.each([
    { label: '正常对照', interruptSeat: null as SeatId | null, resumeMs: null as number | null },
    {
      label: '末席（9 号）双引擎拒绝默认写后超时重进',
      interruptSeat: 9 as SeatId,
      resumeMs: 5_000,
    },
  ])('末 3 席连续默认动作（含双引擎拒绝） · $label', async ({ interruptSeat, resumeMs }) => {
    await runSignupCase({
      interruptSeat,
      resumeMs,
      seats: tailThreeSpecs,
      expectedRejected: 2,
      expectedDegradation: { consecutive: 3, total: 3, warned: true },
      forbidden: /非法映射|非法自曝|不应采用的隐藏推理/,
      makeDecider: (gameId) =>
        decisionAgent(gameId, ({ ctx: projected, selection }, init) => {
          const seat = projected.self.seat;
          if (seat === 7) return { action: 'kill', target: 3, reason: `非法映射-${selection}` };
          if (seat === 8) return sdkResponse('{bad-json', init);
          if (seat === 9) return { action: 'expose', reason: `非法自曝-${selection}` };
          return signupReply(tailThreeSpecs, seat);
        }),
    });
  });
});

describe('CR-032 · 批量上警全部正常成功在 submit 后中断对照（种子 3、玩家 2）', () => {
  const allAdoptedSpecs: readonly SeatExpectation[] = AI_SEATS.map((seat) =>
    adopted(seat, seat === 1 || seat === 5),
  );

  it.each([
    { label: '正常对照', interruptSeat: null as SeatId | null, resumeMs: null as number | null },
    { label: '首席（1 号）写后中断', interruptSeat: 1 as SeatId, resumeMs: 100 },
    { label: '末席（9 号）写后超时重进', interruptSeat: 9 as SeatId, resumeMs: 5_000 },
  ])('$label，恢复后只记一次表态、理由与采纳关联', async ({ interruptSeat, resumeMs }) => {
    await runSignupCase({
      interruptSeat,
      resumeMs,
      seats: allAdoptedSpecs,
      expectedRejected: 0,
      expectedDegradation: { consecutive: 0, total: 0, warned: false },
      forbidden: /不应采用的隐藏推理/,
      makeDecider: (gameId) =>
        decisionAgent(gameId, ({ ctx: projected }) =>
          signupReply(allAdoptedSpecs, projected.self.seat),
        ),
    });
  });
});
