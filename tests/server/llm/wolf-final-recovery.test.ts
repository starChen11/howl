import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import type { GameRecord } from '@server/store/game-registry';
import { committedMessages } from '@server/stream/committed';
import {
  assertMidCrashState,
  createWolfFinalHarness,
  type FinalFaultPoint,
  type FinalRecoveryExpectation,
  type WolfFinalHarness,
} from './wolf-final-fixture';

const FIXED_START = Date.UTC(2026, 11, 27, 1, 0, 0);
const MODEL_TIMEOUT_MS = 4_000;
const WOLF_CHAT_MS = 10_000;
const RESUME_AFTER_MS = 1;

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

const CASES: readonly { label: string; fault: FinalFaultPoint }[] = [
  { label: '不中断对照', fault: 'continuous' },
  { label: '故障事件 appendEvents 原调用之后抛一次', fault: 'after-append-degraded' },
  { label: '记账 recordDecisionOutcome 写入前抛一次', fault: 'before-record-outcome' },
  { label: '记账 recordDecisionOutcome 写入后抛一次', fault: 'after-record-outcome' },
  { label: '代替准备已写后中断对照', fault: 'after-ready-written' },
];

async function assertOutcomeAndViews(
  h: WolfFinalHarness,
  record: GameRecord,
  input: {
    playerSeat: 1 | 2;
    actor: SeatId;
    finalCallSeq: number | undefined;
    faultSeq: number | undefined;
    readySeq: number | undefined;
    totalCalls: number;
  },
) {
  const { playerSeat, actor, finalCallSeq, faultSeq, readySeq, totalCalls } = input;
  const state = h.registry.stateOf(record);
  expect(replay(record.events as never)).toEqual(state);
  const faultPayload = { seat: actor, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' };

  const degradedEntries = (record.decisionOutcomes ?? []).filter(
    (entry) =>
      entry.seat === actor && entry.phase === 'NIGHT_WOLF_CHAT' && entry.status === 'degraded',
  );
  expect(degradedEntries).toMatchObject([
    {
      decisionSeq: finalCallSeq,
      seat: actor,
      day: 1,
      phase: 'NIGHT_WOLF_CHAT',
      status: 'degraded',
      visibleTo: 'wolves',
      reason: 'timeout',
      actionType: 'WOLF_READY',
      eventSeq: readySeq,
      degradedSeq: faultSeq,
      flags: ['fallback'],
    },
  ]);

  const actorRows = decisionOutcomeReport(h.gameId, record).filter((r) => r.seat === actor);
  expect(actorRows).toHaveLength(2);
  expect(actorRows.some((r) => r.unknown)).toBe(false);
  expect(actorRows[0]).toMatchObject({
    status: 'adopted',
    actionType: 'WOLF_CHAT',
    fallback: false,
    unknown: false,
  });
  expect(actorRows[1]).toMatchObject({
    decisionSeq: finalCallSeq,
    seat: actor,
    day: 1,
    phase: 'NIGHT_WOLF_CHAT',
    status: 'degraded',
    reason: 'timeout',
    actionType: 'WOLF_READY',
    eventSeq: readySeq,
    degradedSeq: faultSeq,
    fallback: true,
    unknown: false,
    flags: ['fallback'],
    attempts: [
      {
        attempt: 1,
        selection: 1,
        ok: false,
        failure: 'TIMEOUT',
        errorCode: 'TIMEOUT',
        latencyMs: MODEL_TIMEOUT_MS,
      },
    ],
  });

  const { version, view } = await h.getView();
  expect(version).toBe(state.seq);
  const notices = fallbackNotices(view, buildEventTimes(view), null);
  const streamDegraded = committedMessages(record, state).filter((m) => m.type === 'degraded');
  if (playerSeat === 1) {
    expect(view.privateEvents.filter((e) => e.type === 'DEGRADED')).toMatchObject([
      { seq: faultSeq, visibleTo: 'wolves', payload: faultPayload },
    ]);
    expect(streamDegraded).toMatchObject([{ id: faultSeq, ...faultPayload, consecutive: 1 }]);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.summary).toContain(`${actor} 号`);
    expect(notices[0]?.summary).toContain('等待超时');
    expect(notices[0]?.detail).toMatch(/^第 1 夜 · .*等待超时/);
  } else {
    expect(notices).toEqual([]);
    expect(streamDegraded).toEqual([]);
    expect(JSON.stringify(view)).not.toMatch(/先刀五|改刀九|不应出现的新刀口|DEGRADED/);
  }

  const snapshot = buildReplaySnapshot(state, record.events, {
    gameId: h.gameId,
    seed: 3,
    finishedAt: Date.now(),
    aiMode: 'model',
    playerSeat,
  });
  expect(snapshot.degraded).toEqual([faultSeq]);
  expect(snapshot.usage?.calls).toBe(totalCalls);
  expect(JSON.stringify(snapshot)).not.toMatch(/改刀九|不应出现的新刀口/);
  const timelineFault = snapshot.timeline.find((entry) => entry.seq === faultSeq);
  expect(timelineFault?.degradation).toMatchObject({
    ...faultPayload,
    action: 'action',
    reasonLabel: '等待超时',
  });
}

async function assertRecovered(h: WolfFinalHarness, exp: FinalRecoveryExpectation) {
  const { fault, playerSeat, actor, start, expectedSeats, finalCallIndex, expectedThoughts } = exp;
  expect(h.isRunning()).toBe(false);
  expect(h.hungCount()).toBe(1);
  expect(h.loopErrors()).toHaveLength(fault === 'continuous' ? 0 : 1);

  const record = await h.getRecord();
  expect(h.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');

  const calls = callsOf(h.gameId);
  expect(calls.map((c) => c.seat)).toEqual(expectedSeats);
  const finalCall = calls[finalCallIndex];
  expect(finalCall).toMatchObject({
    seat: actor,
    ok: false,
    failure: 'TIMEOUT',
    errorCode: 'TIMEOUT',
    latencyMs: MODEL_TIMEOUT_MS,
    attempt: 1,
    selection: 1,
  });
  expect(calls.filter((c) => c.seat === actor)).toHaveLength(2);

  const chats = record.events
    .filter((e) => e.type === 'WOLF_CHAT_POSTED')
    .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
  expect(chats).toEqual(['先刀五']);

  const readies = record.events.filter((e) => e.type === 'WOLF_READY_MARKED');
  expect(readies).toHaveLength(3);
  expect(
    readies.map((e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat).sort((a, b) => a - b),
  ).toEqual([1, 4, 8]);
  const actorReady = readies.find(
    (e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat === actor,
  );
  const readyTs =
    fault === 'continuous' || fault === 'after-ready-written'
      ? start + MODEL_TIMEOUT_MS
      : start + MODEL_TIMEOUT_MS + RESUME_AFTER_MS;
  expect(actorReady).toMatchObject({ ts: readyTs, payload: { seat: actor } });

  const faults = record.events.filter((e) => e.type === 'DEGRADED');
  expect(faults).toMatchObject([
    {
      visibleTo: 'wolves',
      // 请求始终在 4000 ms 到期。提交前中断时，故障和结果到复进时才落盘。
      ts: start + MODEL_TIMEOUT_MS + (fault === 'before-record-outcome' ? RESUME_AFTER_MS : 0),
      payload: { seat: actor, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
    },
  ]);
  expect(record.events.filter((e) => e.type === 'REJECTED')).toEqual([]);

  const thoughts = record.events
    .filter((e) => e.type === 'AI_THOUGHT')
    .map((e) => e.payload as GameEventMap['AI_THOUGHT']);
  expect(thoughts.map((t) => [t.seat, t.decisionAction, t.reason])).toEqual(expectedThoughts);

  // 确认 submit 的可选参数 wolfDecision 仍完整透传，所有成功采纳项均有账本记录。
  const adoptedSeats = (record.decisionOutcomes ?? [])
    .filter((entry) => entry.phase === 'NIGHT_WOLF_CHAT' && entry.status === 'adopted')
    .map((entry) => entry.seat);
  const expectedAdopted: SeatId[] = playerSeat === 2 ? [1, 4, 8] : [4, 8];
  expect(adoptedSeats).toEqual(expectedAdopted);

  await assertOutcomeAndViews(h, record, {
    playerSeat,
    actor,
    finalCallSeq: finalCall?.seq,
    faultSeq: faults[0]?.seq,
    readySeq: actorReady?.seq,
    totalCalls: calls.length,
  });
}

describe('CR-032 · 种子 3 玩家 2（非狼）· 狼聊第 1 席最后准备 4000ms 超时中断恢复', () => {
  it.each(CASES)(
    '$label，1ms 后无新消息同局恢复，不重问、无新刀口且只记一次代替准备与原原因',
    async ({ fault }) => {
      const h = await createWolfFinalHarness({
        playerSeat: 2,
        actor: 1,
        fault,
        wolfChatMs: WOLF_CHAT_MS,
      });
      try {
        await h.play();
        expect(h.hungCount()).toBe(1);
        expect(h.isRunning()).toBe(true);

        await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS);

        if (fault !== 'continuous') {
          await assertMidCrashState(h, {
            fault,
            actor: 1,
            start: FIXED_START,
            preCrashSeats: [1, 4, 8, 1],
          });
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.play();
        }

        await assertRecovered(h, {
          fault,
          playerSeat: 2,
          actor: 1,
          start: FIXED_START,
          expectedSeats: [1, 4, 8, 1, 4, 8],
          finalCallIndex: 3,
          expectedThoughts: [
            [1, 'WOLF_CHAT', '首夜开场'],
            [4, 'WOLF_READY', '4号最终准备'],
            [8, 'WOLF_READY', '8号最终准备'],
          ],
        });
      } finally {
        await h.app.close();
      }
    },
  );
});

describe('CR-032 · 种子 3 玩家 1（狼）· 狼聊最后准备 4000ms 超时中断恢复', () => {
  it.each(CASES)(
    '$label，1ms 后无新消息同局恢复，狼视角授权提示与账本/回看一致',
    async ({ fault }) => {
      const h = await createWolfFinalHarness({
        playerSeat: 1,
        actor: 4,
        fault,
        wolfChatMs: WOLF_CHAT_MS,
      });
      try {
        await h.markTurnReady();
        await h.play();
        await h.postAction({ type: 'WOLF_READY', seat: 1, ts: Date.now() });
        expect(h.hungCount()).toBe(1);
        expect(h.isRunning()).toBe(true);

        await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS);

        if (fault !== 'continuous') {
          await assertMidCrashState(h, {
            fault,
            actor: 4,
            start: FIXED_START,
            preCrashSeats: [4, 8, 4],
          });
          await vi.advanceTimersByTimeAsync(RESUME_AFTER_MS);
          h.markResumed();
          await h.play();
        }

        await assertRecovered(h, {
          fault,
          playerSeat: 1,
          actor: 4,
          start: FIXED_START,
          expectedSeats: [4, 8, 4, 8],
          finalCallIndex: 2,
          expectedThoughts: [
            [4, 'WOLF_CHAT', '首夜开场'],
            [8, 'WOLF_READY', '8号最终准备'],
          ],
        });
      } finally {
        await h.app.close();
      }
    },
  );
});
