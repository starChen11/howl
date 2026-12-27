import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEGRADATION_REASON_LABELS, type DegradationReason } from '@shared/degradation';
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
import { callsOf, resetUsage } from '@server/llm/usage';
import { committedMessages } from '@server/stream/committed';

import {
  crashAfterSubmit,
  decisionAgent,
  expectCrashLogged,
  expectSpeechEvidence,
  sdkResponse,
  setupInterruptedTable,
  type InterruptedTable,
  type TableView,
} from './interrupted-table';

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

interface SpeechCheck {
  gameId: string;
  out: TableView;
  snapshot: ReturnType<InterruptedTable['snapshotOf']>;
  seat2Calls: number;
  rejectedCount: number;
  speechSeq: number;
  flags: DecisionOutcomeFlag[];
  degradedReason?: DegradationReason;
  adoptedText?: string;
  adoptedReason?: string;
  interrupted?: boolean;
  forbidden: RegExp;
}

function expectSeat2AndFollowup(input: SpeechCheck) {
  const { gameId, out, snapshot, seat2Calls, rejectedCount, speechSeq, flags, degradedReason } =
    input;
  const { record, state, view } = out;
  const degraded = degradedReason !== undefined;
  const seat2TailSeq = speechSeq + (input.interrupted ? 0 : 1);
  const seat3SpeechSeq = seat2TailSeq + 1;

  expect(replay(record.events as never)).toEqual(state);
  expect(state.phase).toBe('DAY_SHERIFF_WITHDRAW');
  expect(record.events.filter((e) => e.type === 'REJECTED')).toHaveLength(rejectedCount);
  expect(record.applied.filter((a) => a.type === 'SPEECH')).toHaveLength(2);

  const calls = callsOf(gameId);
  const seat2CallList = calls.filter((c) => c.seat === 2);
  const seat3CallList = calls.filter((c) => c.seat === 3);
  expect(seat2CallList).toHaveLength(seat2Calls);
  expect(seat2CallList.every((c) => c.seq === 26)).toBe(true);
  expect(seat3CallList).toHaveLength(1);
  expect(seat3CallList[0]?.seq).toBe(seat2TailSeq);
  expect(calls).toHaveLength(seat2Calls + 1);

  const seat2Speeches = record.events.filter(
    (e) => e.type === 'SHERIFF_SPEECH' && (e.payload as GameEventMap['SHERIFF_SPEECH']).seat === 2,
  );
  expect(seat2Speeches).toHaveLength(1);
  expect(seat2Speeches[0]).toMatchObject({
    seq: speechSeq,
    payload: degraded
      ? { seat: 2, text: '我先过。', speechSource: 'system' }
      : { seat: 2, text: input.adoptedText, speechSource: 'speaker' },
  });

  const reports = decisionOutcomeReport(gameId, record);
  expect(reports).toHaveLength(2);
  expect(reports.some((r) => r.unknown)).toBe(false);
  const seat2Report = reports.find((r) => r.seat === 2);
  expect(seat2Report).toMatchObject({
    decisionSeq: 26,
    seat: 2,
    phase: 'DAY_SHERIFF_SPEECH',
    status: degraded ? 'degraded' : 'adopted',
    actionType: 'SPEECH',
    eventSeq: speechSeq,
    speechSeq,
    fallback: degraded,
    unknown: false,
    ...(degraded ? { reason: degradedReason, degradedSeq: seat2TailSeq } : {}),
  });
  expect(seat2Report?.flags).toEqual(expect.arrayContaining(flags));
  expect(seat2Report?.flags).toHaveLength(flags.length);
  expect(reports.find((r) => r.seat === 3)).toMatchObject({
    decisionSeq: seat2TailSeq,
    seat: 3,
    phase: 'DAY_SHERIFF_SPEECH',
    status: 'adopted',
    actionType: 'SPEECH',
    eventSeq: seat3SpeechSeq,
    speechSeq: seat3SpeechSeq,
    fallback: false,
    unknown: false,
    flags: [],
  });

  const notices = fallbackNotices(view, buildEventTimes(view), null);
  const streamFaults = committedMessages(record, state).filter((m) => m.type === 'degraded');
  const streamDone = committedMessages(record, state).filter((m) => m.type === 'done');
  expect(streamDone).toHaveLength(2);
  expect(streamDone).toMatchObject([
    {
      id: speechSeq,
      seat: 2,
      text: degraded ? '我先过。' : input.adoptedText,
      speechSource: degraded ? 'system' : 'speaker',
    },
    { id: seat3SpeechSeq, seat: 3, text: '三号接续发言', speechSource: 'speaker' },
  ]);

  const speechEntry = snapshot.timeline.find((t) => t.seq === speechSeq);
  if (degraded) {
    const label = DEGRADATION_REASON_LABELS[degradedReason];
    const faults = record.events.filter((e) => e.type === 'DEGRADED');
    const shared = { seat: 2, phase: 'DAY_SHERIFF_SPEECH', reason: degradedReason, speechSeq };
    expect(faults).toHaveLength(1);
    expect(faults[0]).toMatchObject({
      seq: seat2TailSeq,
      visibleTo: 'public',
      payload: { ...shared, fallbackText: '我先过。' },
    });
    expect(degradationStateFor(record, 1, state)).toEqual({
      consecutive: 0,
      total: 1,
      warned: false,
    });
    expect(streamFaults).toMatchObject([{ id: seat2TailSeq, ...shared, consecutive: 1 }]);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.seq).toBe(seat2TailSeq);
    expect(notices[0]?.summary).toContain(label);
    expect(notices[0]?.summary).toContain('系统代发');
    expect(notices[0]?.detail).toContain(label);
    expect(notices[0]?.detail).toContain('我先过。');
    expect(snapshot.degraded).toEqual([seat2TailSeq]);
    expect(snapshot.thoughts).toMatchObject([{ seat: 3, reason: '三号接续理由' }]);
    expect(snapshot.thoughts).toHaveLength(1);
    expect(speechEntry?.speechSource).toBe('system');
    expect(speechEntry?.degradedSeq).toBe(seat2TailSeq);
    expect(speechEntry?.evidence).toBeUndefined();
    const faultEntry = snapshot.timeline.find((t) => t.seq === seat2TailSeq);
    expect(faultEntry?.degradation).toMatchObject({
      ...shared,
      action: 'speech',
      reasonLabel: label,
      source: 'system',
      fallbackText: '我先过。',
    });
  } else {
    expect(record.events.filter((e) => e.type === 'DEGRADED')).toEqual([]);
    expect(degradationStateFor(record, 1, state)).toEqual({
      consecutive: 0,
      total: 0,
      warned: false,
    });
    expect(notices).toEqual([]);
    expect(streamFaults).toEqual([]);
    expect(snapshot.degraded).toEqual([]);
    expect(speechEntry?.speechSource).toBe('speaker');
    expectSpeechEvidence(
      snapshot,
      speechSeq,
      input.adoptedText,
      input.interrupted ? undefined : input.adoptedReason,
    );
  }
  expect(JSON.stringify(snapshot)).not.toMatch(input.forbidden);
}

async function runSheriffSpeechCase(
  input: {
    resumeMs: number | null;
    speechSeq: number;
    expectedSource: 'system' | 'speaker';
    crashMessage: string;
    makeDecider: (gameId: string) => Decider;
  },
  verify: (ctx: InterruptedTable, out: TableView) => void,
) {
  const interrupt = input.resumeMs !== null;
  const ctx = await setupInterruptedTable({
    phase: 'DAY_SHERIFF_SPEECH',
    playerSeat: 1,
    maxSteps: interrupt ? 1 : 2,
    makeDecider: input.makeDecider,
  });
  try {
    const crash = interrupt
      ? crashAfterSubmit(
          ctx.registry,
          (action) => action.type === 'SPEECH' && action.seat === 2,
          input.crashMessage,
        )
      : undefined;
    let out = await ctx.play();
    if (crash !== undefined && input.resumeMs !== null) {
      expectCrashLogged(ctx, crash);
      expect(crash.committedEventSeq()).toBe(input.speechSeq);
      expect(crash.passedOptions()).toMatchObject({ speechSource: input.expectedSource });
      expect(out.state.phase).toBe('DAY_SHERIFF_SPEECH');
      expect(
        out.record.events.filter(
          (e) =>
            e.type === 'SHERIFF_SPEECH' && (e.payload as GameEventMap['SHERIFF_SPEECH']).seat === 2,
        ),
      ).toMatchObject([
        { seq: input.speechSeq, payload: { seat: 2, speechSource: input.expectedSource } },
      ]);
      if (input.resumeMs > 0) {
        await vi.advanceTimersByTimeAsync(input.resumeMs);
        vi.stubEnv('LLM_TIMEOUT_MS', '30000');
      }
      out = await ctx.play();
    }
    expect(ctx.makeDecider).toHaveBeenCalledTimes(interrupt ? 2 : 1);
    expect(ctx.consoleError).toHaveBeenCalledTimes(interrupt ? 1 : 0);
    verify(ctx, out);
  } finally {
    await ctx.app.close();
  }
}

describe('CR-032 · 警上发言经两次非法选择，代发行动 submit 成功后抛一次并恢复同局', () => {
  const baseCases = [
    {
      kind: 'double-mapping' as const,
      seat2Calls: 2,
      rejectedCount: 0,
      speechSeq: 27,
      expectedReason: 'retry-fallback' as const,
      flags: ['mapping-rejected', 'fallback'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'double-engine' as const,
      seat2Calls: 2,
      rejectedCount: 2,
      speechSeq: 29,
      expectedReason: 'retry-fallback' as const,
      flags: ['engine-rejected', 'reselect', 'fallback'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'double-format' as const,
      seat2Calls: 2,
      rejectedCount: 0,
      speechSeq: 27,
      expectedReason: 'invalid-format' as const,
      flags: ['fallback'] as DecisionOutcomeFlag[],
    },
  ];
  const cases = baseCases.flatMap((item) => {
    const delays = item.kind === 'double-format' ? [null, 5_000] : [null, 0, 5_000];
    return delays.map((resumeMs) => ({ ...item, resumeMs }));
  });

  it.each(cases)(
    '$kind · 写后中断 $resumeMs ms，只出现一次原短句、原原因、降级与决定关联',
    async ({ kind, seat2Calls, rejectedCount, speechSeq, expectedReason, flags, resumeMs }) => {
      await runSheriffSpeechCase(
        {
          resumeMs,
          speechSeq,
          expectedSource: 'system',
          crashMessage: '二号代发提交后中断',
          makeDecider: (gameId) =>
            decisionAgent(gameId, ({ ctx: projected, selection }, init) => {
              if (projected.self.seat === 3) {
                return { action: 'speak', speech: '三号接续发言', reason: '三号接续理由' };
              }
              if (kind === 'double-mapping') {
                return { action: 'kill', target: 3, reason: `非法映射${selection}` };
              }
              if (kind === 'double-engine') {
                return { action: 'expose', reason: `非法自曝${selection}` };
              }
              return sdkResponse('{not-json', init);
            }),
        },
        (ctx, out) => {
          expectSeat2AndFollowup({
            gameId: ctx.gameId,
            out,
            snapshot: ctx.snapshotOf(out.record, out.state),
            seat2Calls,
            rejectedCount,
            speechSeq,
            flags,
            degradedReason: expectedReason,
            forbidden: /非法映射|非法自曝|不应采用的隐藏推理/,
          });
        },
      );
    },
  );
});

describe('CR-032 · 警上发言正常成功与改选成功在 submit 后中断对照', () => {
  const baseCases = [
    {
      kind: 'plain-success' as const,
      seat2Calls: 1,
      rejectedCount: 0,
      speechSeq: 27,
      adoptedText: '二号原话',
      adoptedReason: '二号原话理由',
      flags: [] as DecisionOutcomeFlag[],
    },
    {
      kind: 'engine-then-success' as const,
      seat2Calls: 2,
      rejectedCount: 1,
      speechSeq: 28,
      adoptedText: '二号改选原话',
      adoptedReason: '二号改选理由',
      flags: ['engine-rejected', 'reselect'] as DecisionOutcomeFlag[],
    },
  ];
  const cases = baseCases.flatMap((item) => {
    const delays = item.kind === 'plain-success' ? [null, 0, 5_000] : [null, 5_000];
    return delays.map((resumeMs) => ({ ...item, resumeMs }));
  });

  it.each(cases)(
    '$kind · 写后中断 $resumeMs ms，保留原话、原理由与采纳关联且正常组无额外调用',
    async ({
      kind,
      seat2Calls,
      rejectedCount,
      speechSeq,
      adoptedText,
      adoptedReason,
      flags,
      resumeMs,
    }) => {
      await runSheriffSpeechCase(
        {
          resumeMs,
          speechSeq,
          expectedSource: 'speaker',
          crashMessage: '二号原话提交后中断',
          makeDecider: (gameId) =>
            decisionAgent(gameId, ({ ctx: projected, selection }) => {
              if (projected.self.seat === 3) {
                return { action: 'speak', speech: '三号接续发言', reason: '三号接续理由' };
              }
              if (kind === 'engine-then-success' && selection === 1) {
                return { action: 'expose', reason: '首次非法自曝' };
              }
              return { action: 'speak', speech: adoptedText, reason: adoptedReason };
            }),
        },
        (ctx, out) => {
          expectSeat2AndFollowup({
            gameId: ctx.gameId,
            out,
            snapshot: ctx.snapshotOf(out.record, out.state),
            seat2Calls,
            rejectedCount,
            speechSeq,
            flags,
            interrupted: resumeMs !== null,
            adoptedText,
            adoptedReason,
            forbidden: /首次非法自曝|不应采用的隐藏推理/,
          });
        },
      );
    },
  );
});
