import { afterEach, describe, expect, it, vi } from 'vitest';

import { scriptedAgent } from '@server/ai/agent';
import { API_KEY_ENV } from '@server/llm/config';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from './orchestrator-decision-table';

import { step } from '@engine/step';
import type { CallMeta } from '@server/llm/meta';
import { callsOf, resetUsage, usageMetaLog } from '@server/llm/usage';
import {
  decisionOutcomeReport,
  degradationConsecutiveBySeq,
  degradationStateFor,
  sanitizeDecisionOutcome,
  withDecisionOutcome,
  type DecisionOutcomeEntry,
  type OutcomeCarrier,
} from '@server/ai/decision-outcome';
import { lobbyState, startActionOf } from '../fixtures/states';

const started = (() => {
  const lobby = lobbyState({ seed: 90210 });
  return step(lobby, startActionOf(lobby)).state;
})();

const wolf = started.seats.find((seat) => seat.role === 'wolf')?.seat ?? 1;
const villager = started.seats.find((seat) => seat.role === 'villager')?.seat ?? 2;
const seer = started.seats.find((seat) => seat.role === 'seer')?.seat ?? 3;

function entry(overrides: Record<string, unknown> = {}): DecisionOutcomeEntry {
  return {
    decisionSeq: 10,
    seat: wolf,
    day: 1,
    phase: 'DAY_SPEECH',
    status: 'degraded',
    visibleTo: 'public',
    anchorSeq: 12,
    degradedSeq: 12,
    reason: 'model-error',
    ...overrides,
  } as unknown as DecisionOutcomeEntry;
}

const carrier = (
  entries: DecisionOutcomeEntry[],
  playerSeat = villager,
): OutcomeCarrier & { decisionOutcomes: DecisionOutcomeEntry[] } => ({
  gameId: started.gameId,
  playerSeat,
  decisionOutcomes: entries,
});

const BASE: CallMeta = {
  gameId: 'g',
  seat: wolf,
  seq: 12,
  day: 1,
  phase: 'DAY_SHERIFF_SPEECH',
  model: 'test-model',
  thinking: true,
  latencyMs: 17,
  inputTokens: 11,
  outputTokens: 4,
  cachedTokens: 0,
  selection: 1,
  attempt: 1,
  ok: true,
};

afterEach(() => {
  vi.unstubAllEnvs();
  resetUsage();
});

it.each(['DAY_SHERIFF_SIGNUP', 'DAY_SHERIFF_SPEECH'] as const)(
  '重选两次均被拒绝，%s 只关联实际采用的补位和一条降级',
  async (phase) => {
    vi.stubEnv(API_KEY_ENV, 'local-fixture');
    const { deps, state } = await table(phase, 1, { skipFirstSpeech: false });
    const agent = modelAgent(deps.gameId, () => ({ action: 'expose', reason: '不可采纳的理由' }));
    const { record } = await runGame({
      ...deps,
      maxSteps: 2,
      decide: (input) =>
        input.seat === 2 && input.phase === phase ? agent(input) : scriptedAgent(input),
    });
    const reports = decisionOutcomeReport(deps.gameId, record).filter((r) => r.seat === 2);
    const actionType = phase === 'DAY_SHERIFF_SIGNUP' ? 'SHERIFF_SIGNUP' : 'SPEECH';
    const committed = record.events.find(
      (e) =>
        e.seq > state.seq && e.type === (actionType === 'SPEECH' ? 'SHERIFF_SPEECH' : actionType),
    );
    const fault = record.events.find((e) => e.type === 'DEGRADED');
    expect(committed).toBeDefined();
    expect(fault).toBeDefined();
    expect(reports).toHaveLength(1);
    expect(reports[0]?.attempts.map((a) => [a.selection, a.attempt])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(reports[0]).toMatchObject({
      status: 'degraded',
      decisionSeq: state.seq,
      actionType,
      eventSeq: committed?.seq,
      degradedSeq: fault?.seq,
    });
    expect(reports[0]?.flags).toEqual(
      expect.arrayContaining(['engine-rejected', 'reselect', 'fallback']),
    );
    expect(JSON.stringify(reports)).not.toContain('不可采纳的理由');
  },
);

describe('RFC-010 §2.6 · 服务端决策结果脱敏与未知', () => {
  it('只保留白名单字段：提示词、台词、隐藏推理、原始错误与密钥都不进入账本', () => {
    const untrusted = {
      ...entry({ reason: 'RAW-ERROR' }),
      prompt: 'RAW-PROMPT',
      speech: 'RAW-SPEECH',
      speechText: 'RAW-SPEECH-TEXT',
      reasoning_content: 'RAW-THOUGHT',
      response: { message: 'RAW-BODY' },
      apiKey: 'RAW-KEY',
      extra: 'RAW-EXTRA',
    } as unknown as DecisionOutcomeEntry;
    const safe = sanitizeDecisionOutcome(untrusted);
    expect(safe).toEqual({
      decisionSeq: 10,
      seat: wolf,
      day: 1,
      phase: 'DAY_SPEECH',
      status: 'degraded',
      visibleTo: 'public',
      anchorSeq: 12,
      degradedSeq: 12,
      reason: 'unknown',
    });
    expect(JSON.stringify(safe)).not.toContain('RAW');

    const updated = withDecisionOutcome(carrier([]), untrusted);
    expect(JSON.stringify(updated)).not.toContain('RAW');
  });

  it('同一决策的重复记录按原位更新，不重复累计', () => {
    const first = withDecisionOutcome(
      carrier([]),
      entry({ status: 'unknown', degradedSeq: undefined }),
    );
    const second = withDecisionOutcome(first, entry());
    expect(second.decisionOutcomes).toHaveLength(1);
    expect(second.decisionOutcomes[0]).toMatchObject({
      status: 'degraded',
      degradedSeq: 12,
      reason: 'model-error',
    });
  });

  it('区分请求/输出失败、改选与最终结果，保留缺失用量与未知原因', () => {
    const calls: CallMeta[] = [
      {
        ...BASE,
        ok: false,
        failure: 'RATE_LIMITED',
        latencyMs: 5,
        inputTokens: 7,
        outputTokens: 0,
        cachedTokens: null,
      },
      { ...BASE, selection: 1, attempt: 2, latencyMs: 8 },
      {
        ...BASE,
        selection: 2,
        attempt: 1,
        latencyMs: 11,
        inputTokens: null,
        outputTokens: 6,
        cachedTokens: 2,
      },
    ];
    for (const call of calls) usageMetaLog.record(call);
    const record = withDecisionOutcome(
      carrier([]),
      entry({
        decisionSeq: 12,
        seat: wolf,
        phase: 'DAY_SHERIFF_SPEECH',
        visibleTo: 'public',
        status: 'adopted',
        actionType: 'SPEECH',
        eventSeq: 30,
        speechSeq: 30,
        degradedSeq: undefined,
        reason: undefined,
        flags: ['mapping-rejected', 'engine-rejected', 'reselect'],
      }),
    );
    const [report] = decisionOutcomeReport('g', record);
    expect(report).toMatchObject({
      gameId: 'g',
      decisionSeq: 12,
      seat: wolf,
      status: 'adopted',
      actionType: 'SPEECH',
      eventSeq: 30,
      speechSeq: 30,
      selections: 2,
      totalLatencyMs: 24,
      flags: ['mapping-rejected', 'engine-rejected', 'reselect'],
      unknown: false,
      fallback: false,
    });
    expect(report?.attempts).toEqual([
      {
        selection: 1,
        attempt: 1,
        ok: false,
        failure: 'RATE_LIMITED',
        errorCode: 'RATE_LIMITED',
        model: 'test-model',
        thinking: true,
        latencyMs: 5,
        inputTokens: 7,
        outputTokens: 0,
        cachedTokens: null,
      },
      {
        selection: 1,
        attempt: 2,
        ok: true,
        model: 'test-model',
        thinking: true,
        latencyMs: 8,
        inputTokens: 11,
        outputTokens: 4,
        cachedTokens: 0,
      },
      {
        selection: 2,
        attempt: 1,
        ok: true,
        model: 'test-model',
        thinking: true,
        latencyMs: 11,
        inputTokens: null,
        outputTokens: 6,
        cachedTokens: 2,
      },
    ]);
    expect(JSON.stringify(report)).not.toMatch(/RAW-|prompt|speechText|reasoning_content/);

    usageMetaLog.record({
      ...BASE,
      seq: 40,
      ok: false,
      failure: 'TIMEOUT',
    });
    usageMetaLog.record({
      ...BASE,
      seq: 41,
      ok: false,
      failure: 'ABORTED',
    });
    const unknownReports = decisionOutcomeReport('g', carrier([]));
    const timedOut = unknownReports.find((item) => item.decisionSeq === 40);
    expect(timedOut).toMatchObject({
      status: 'unknown',
      unknown: true,
      reason: 'unknown',
      flags: ['unknown'],
      totalLatencyMs: 17,
    });
    expect(timedOut?.eventSeq).toBeUndefined();
    const cancelled = unknownReports.find((item) => item.decisionSeq === 41);
    expect(cancelled).toMatchObject({ status: 'cancelled', unknown: true });
    expect(cancelled?.eventSeq).toBeUndefined();
  });

  it('证据不足不能从成功响应或短句倒推：缺降级关联记未知，缺原因记未知', () => {
    const missingReference = withDecisionOutcome(
      carrier([]),
      entry({
        decisionSeq: 50,
        visibleTo: 'public',
        degradedSeq: undefined,
        status: 'degraded',
      }),
    );
    const [report] = decisionOutcomeReport('g', missingReference);
    expect(report).toMatchObject({ status: 'unknown', unknown: true, reason: 'unknown' });
    expect(report?.degradedSeq).toBeUndefined();

    const missingReason = withDecisionOutcome(
      carrier([]),
      entry({ decisionSeq: 51, reason: undefined, degradedSeq: 60, anchorSeq: 60 }),
    );
    const reasonReport = decisionOutcomeReport('g', missingReason).find(
      (item) => item.decisionSeq === 51,
    );
    expect(reasonReport).toMatchObject({
      status: 'degraded',
      reason: 'unknown',
      unknown: false,
      fallback: true,
    });
    expect(callsOf('g')).toEqual([]);
  });
});

describe('RFC-010 §2.4 / §2.5 · 连续降级按观察者可见最终结果计算', () => {
  it('公开与私密混合只计入有权观察者；成功清零、取消与未知不计、告警保留一次', () => {
    const record = carrier([
      entry({ decisionSeq: 1, visibleTo: 'public', degradedSeq: 10, anchorSeq: 10 }),
      entry({
        decisionSeq: 2,
        visibleTo: 'wolves',
        degradedSeq: 20,
        anchorSeq: 20,
        phase: 'NIGHT_WOLF_CHAT',
      }),
      entry({
        decisionSeq: 3,
        visibleTo: 'wolves',
        degradedSeq: 30,
        anchorSeq: 30,
        phase: 'NIGHT_WOLF_CHAT',
      }),
      entry({
        decisionSeq: 4,
        visibleTo: 'public',
        status: 'adopted',
        actionType: 'SPEECH',
        eventSeq: 40,
        speechSeq: 40,
        degradedSeq: undefined,
        anchorSeq: 40,
        reason: undefined,
      }),
      entry({
        decisionSeq: 5,
        visibleTo: 'public',
        status: 'cancelled',
        degradedSeq: undefined,
        anchorSeq: 45,
        reason: undefined,
      }),
      entry({
        decisionSeq: 6,
        visibleTo: 'public',
        status: 'unknown',
        degradedSeq: undefined,
        anchorSeq: 46,
        reason: 'unknown',
      }),
      entry({ decisionSeq: 7, visibleTo: 'public', degradedSeq: 50, anchorSeq: 50 }),
    ]);

    expect(degradationConsecutiveBySeq(record, wolf, started)).toEqual({
      10: 1,
      20: 2,
      30: 3,
      50: 1,
    });
    expect(degradationConsecutiveBySeq(record, villager, started)).toEqual({
      10: 1,
      50: 1,
    });
    expect(degradationConsecutiveBySeq(record, seer, started)).toEqual({
      10: 1,
      50: 1,
    });
    expect(degradationStateFor(record, wolf, started)).toEqual({
      consecutive: 1,
      total: 4,
      warned: true,
    });
    expect(degradationStateFor(record, villager, started)).toEqual({
      consecutive: 1,
      total: 2,
      warned: false,
    });
  });
});
