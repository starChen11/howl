import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';

import { assertMidCrashState, type WolfFinalHarness } from './wolf-final-fixture';
import {
  ACTOR_SEAT,
  FIRST_PLAYER_CHAT,
  FIXED_START,
  FOLLOWUP_REASON,
  FOLLOWUP_SPEECH,
  FORBIDDEN_REASON,
  FORBIDDEN_SPEECH,
  MODEL_TIMEOUT_MS,
  OPENING_REASON,
  OPENING_SPEECH,
  PLAYER_SEAT,
  REDISCUSS_REASON,
  REDISCUSS_SPEECH,
  RESUME_AFTER_MS,
  SECOND_PLAYER_CHAT,
  WOLF_CHAT_MS,
  assertAuthorizedFaultViews,
  createWolfReadyReentryHarness,
  runToQuietTimeout,
  type ReadyReentryFault,
} from './wolf-ready-reentry-fixture';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(FIXED_START);
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', String(MODEL_TIMEOUT_MS));
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(WOLF_CHAT_MS));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const CASES: readonly { label: string; fault: ReadyReentryFault }[] = [
  { label: '无中断正常对照', fault: 'continuous' },
  { label: '记账 recordDecisionOutcome 写入前抛一次', fault: 'before-record-outcome' },
  { label: '故障 appendEvents 写入后抛一次', fault: 'after-append-degraded' },
];

const PRE_CRASH_SEATS = [4, 8, 4, 8, 4] as const;

const TIMEOUT_ATTEMPT = {
  attempt: 1,
  selection: 1,
  ok: false,
  failure: 'TIMEOUT',
  errorCode: 'TIMEOUT',
  latencyMs: MODEL_TIMEOUT_MS,
};

async function assertCommonSettled(
  h: WolfFinalHarness,
  fault: ReadyReentryFault,
  timeoutAt: number,
) {
  expect(h.isRunning()).toBe(false);
  expect(h.hungCount()).toBe(1);
  expect(h.loopErrors()).toHaveLength(fault === 'continuous' ? 0 : 1);

  const record = await h.getRecord();
  expect(h.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  expect(record.events.filter((e) => e.type === 'REJECTED')).toEqual([]);

  const calls = callsOf(h.gameId);
  const finalCall = calls[4];
  expect(finalCall).toMatchObject({ seat: ACTOR_SEAT, ...TIMEOUT_ATTEMPT });

  const readies = record.events.filter((e) => e.type === 'WOLF_READY_MARKED');
  expect(readies).toHaveLength(3);
  expect(
    readies.map((e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat).sort((a, b) => a - b),
  ).toEqual([1, 4, 8]);
  const actorReady = readies.find(
    (e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat === ACTOR_SEAT,
  );
  expect(actorReady).toBeDefined();

  const faults = record.events.filter((e) => e.type === 'DEGRADED');
  expect(faults).toMatchObject([
    {
      visibleTo: 'wolves',
      ts: timeoutAt + (fault === 'before-record-outcome' ? RESUME_AFTER_MS : 0),
      payload: { seat: ACTOR_SEAT, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
    },
  ]);

  const degradedEntries = (record.decisionOutcomes ?? []).filter(
    (entry) =>
      entry.seat === ACTOR_SEAT && entry.phase === 'NIGHT_WOLF_CHAT' && entry.status === 'degraded',
  );
  expect(degradedEntries).toMatchObject([
    {
      decisionSeq: finalCall?.seq,
      seat: ACTOR_SEAT,
      day: 1,
      phase: 'NIGHT_WOLF_CHAT',
      status: 'degraded',
      visibleTo: 'wolves',
      reason: 'timeout',
      degradedSeq: faults[0]?.seq,
      flags: ['fallback'],
    },
  ]);

  const actorRows = decisionOutcomeReport(h.gameId, record).filter((r) => r.seat === ACTOR_SEAT);
  expect(actorRows.some((r) => r.unknown)).toBe(false);

  return {
    record,
    calls,
    finalCall,
    actorReady,
    faultSeq: faults[0]?.seq,
    degradedEntries,
    actorRows,
  };
}

describe('CR-032 · 种子 3 狼玩家 1 等 15 秒触发 4 号 4 秒超时 · 只按准备再进入', () => {
  it.each(CASES)(
    '$label，玩家只按准备不视为新消息，不得多问或采用新刀口且保留旧超时记账与提示',
    async ({ fault }) => {
      const h = await createWolfReadyReentryHarness(fault);
      try {
        const { timeoutStart, timeoutAt } = await runToQuietTimeout(h);

        if (fault !== 'continuous') {
          await assertMidCrashState(h, {
            fault,
            actor: ACTOR_SEAT,
            start: timeoutStart,
            preCrashSeats: PRE_CRASH_SEATS,
          });
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.postAction({ type: 'WOLF_READY', seat: PLAYER_SEAT, ts: Date.now() });
          await h.play();
        } else {
          expect(h.isRunning()).toBe(true);
          expect(h.registry.stateOf(await h.getRecord()).phase).toBe('NIGHT_WOLF_CHAT');
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.postAction({ type: 'WOLF_READY', seat: PLAYER_SEAT, ts: Date.now() });
        }

        const { record, calls, finalCall, actorReady, faultSeq, degradedEntries, actorRows } =
          await assertCommonSettled(h, fault, timeoutAt);

        expect(calls.map((c) => c.seat)).toEqual([4, 8, 4, 8, 4, 8]);
        expect(calls.filter((c) => c.seat === ACTOR_SEAT)).toHaveLength(3);

        const chats = record.events
          .filter((e) => e.type === 'WOLF_CHAT_POSTED')
          .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
        expect(chats).toEqual([OPENING_SPEECH, FIRST_PLAYER_CHAT, FOLLOWUP_SPEECH]);

        expect(actorReady).toMatchObject({
          ts: timeoutAt + (fault === 'continuous' ? 0 : RESUME_AFTER_MS),
          payload: { seat: ACTOR_SEAT },
        });

        const thoughts = record.events
          .filter((e) => e.type === 'AI_THOUGHT')
          .map((e) => e.payload as GameEventMap['AI_THOUGHT']);
        expect(thoughts.map((t) => [t.seat, t.decisionAction, t.reason])).toEqual([
          [4, 'WOLF_CHAT', OPENING_REASON],
          [4, 'WOLF_CHAT', FOLLOWUP_REASON],
          [8, 'WOLF_READY', '8号最终准备'],
        ]);

        expect(degradedEntries[0]).toMatchObject({
          actionType: 'WOLF_READY',
          eventSeq: actorReady?.seq,
        });

        expect(actorRows).toHaveLength(3);
        expect(actorRows[0]).toMatchObject({
          status: 'adopted',
          actionType: 'WOLF_CHAT',
          fallback: false,
          unknown: false,
        });
        expect(actorRows[1]).toMatchObject({
          status: 'adopted',
          actionType: 'WOLF_CHAT',
          fallback: false,
          unknown: false,
        });
        expect(actorRows[2]).toMatchObject({
          decisionSeq: finalCall?.seq,
          seat: ACTOR_SEAT,
          day: 1,
          phase: 'NIGHT_WOLF_CHAT',
          status: 'degraded',
          reason: 'timeout',
          actionType: 'WOLF_READY',
          eventSeq: actorReady?.seq,
          degradedSeq: faultSeq,
          fallback: true,
          unknown: false,
          flags: ['fallback'],
          attempts: [TIMEOUT_ATTEMPT],
        });

        await assertAuthorizedFaultViews(h, record, { faultSeq, totalCalls: calls.length });
      } finally {
        await h.app.close();
      }
    },
  );
});

describe('CR-032 · 种子 3 狼玩家 1 等 15 秒触发 4 号 4 秒超时 · 准备后发新话可重议', () => {
  it.each(CASES)(
    '$label，玩家发新话触发重议并采纳新意见，同时保留旧超时故障、授权提示与记账',
    async ({ fault }) => {
      const h = await createWolfReadyReentryHarness(fault);
      try {
        const { timeoutStart, timeoutAt } = await runToQuietTimeout(h);

        if (fault !== 'continuous') {
          await assertMidCrashState(h, {
            fault,
            actor: ACTOR_SEAT,
            start: timeoutStart,
            preCrashSeats: PRE_CRASH_SEATS,
          });
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.postAction({ type: 'WOLF_READY', seat: PLAYER_SEAT, ts: Date.now() });
          await h.postAction({
            type: 'WOLF_CHAT',
            seat: PLAYER_SEAT,
            text: SECOND_PLAYER_CHAT,
            ts: Date.now(),
          });
          await h.play();
        } else {
          expect(h.isRunning()).toBe(true);
          expect(h.registry.stateOf(await h.getRecord()).phase).toBe('NIGHT_WOLF_CHAT');
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.postAction({
            type: 'WOLF_CHAT',
            seat: PLAYER_SEAT,
            text: SECOND_PLAYER_CHAT,
            ts: Date.now(),
          });
          await h.postAction({ type: 'WOLF_READY', seat: PLAYER_SEAT, ts: Date.now() });
        }

        const { record, calls, finalCall, actorReady, faultSeq, degradedEntries, actorRows } =
          await assertCommonSettled(h, fault, timeoutAt);

        expect(calls.slice(5).some((c) => c.seat === ACTOR_SEAT && c.ok)).toBe(true);

        const chats = record.events
          .filter((e) => e.type === 'WOLF_CHAT_POSTED')
          .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
        expect(chats).toEqual([
          OPENING_SPEECH,
          FIRST_PLAYER_CHAT,
          FOLLOWUP_SPEECH,
          SECOND_PLAYER_CHAT,
          REDISCUSS_SPEECH,
        ]);
        expect(chats).not.toContain(FORBIDDEN_SPEECH);

        const thoughts = record.events
          .filter((e) => e.type === 'AI_THOUGHT')
          .map((e) => e.payload as GameEventMap['AI_THOUGHT']);
        expect(thoughts.map((t) => [t.seat, t.decisionAction, t.reason])).toEqual(
          expect.arrayContaining([
            [4, 'WOLF_CHAT', OPENING_REASON],
            [4, 'WOLF_CHAT', FOLLOWUP_REASON],
            [4, 'WOLF_CHAT', REDISCUSS_REASON],
          ]),
        );
        expect(thoughts.some((t) => t.reason === FORBIDDEN_REASON)).toBe(false);

        const adoptedActorChats = (record.decisionOutcomes ?? []).filter(
          (entry) =>
            entry.seat === ACTOR_SEAT &&
            entry.phase === 'NIGHT_WOLF_CHAT' &&
            entry.status === 'adopted' &&
            entry.actionType === 'WOLF_CHAT',
        );
        expect(adoptedActorChats).toHaveLength(3);

        const adoptedActorReadies = (record.decisionOutcomes ?? []).filter(
          (entry) =>
            entry.seat === ACTOR_SEAT &&
            entry.phase === 'NIGHT_WOLF_CHAT' &&
            entry.status === 'adopted' &&
            entry.actionType === 'WOLF_READY',
        );
        if (degradedEntries[0]?.eventSeq !== undefined) {
          expect(degradedEntries[0]).toMatchObject({
            actionType: 'WOLF_READY',
            eventSeq: actorReady?.seq,
          });
          expect(adoptedActorReadies).toEqual([]);
        } else {
          expect(adoptedActorReadies).toMatchObject([{ eventSeq: actorReady?.seq }]);
        }

        expect(actorRows.filter((r) => r.actionType === 'WOLF_CHAT')).toHaveLength(3);
        const degradedRow = actorRows.find((r) => r.status === 'degraded');
        expect(degradedRow).toMatchObject({
          decisionSeq: finalCall?.seq,
          seat: ACTOR_SEAT,
          day: 1,
          phase: 'NIGHT_WOLF_CHAT',
          status: 'degraded',
          reason: 'timeout',
          degradedSeq: faultSeq,
          fallback: true,
          unknown: false,
          flags: ['fallback'],
          attempts: [TIMEOUT_ATTEMPT],
        });

        await assertAuthorizedFaultViews(h, record, { faultSeq, totalCalls: calls.length });
      } finally {
        await h.app.close();
      }
    },
  );
});
