import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { DEGRADATION_REASON_LABELS, type DegradationReason } from '@shared/degradation';
import type { ProjectedContext } from '@shared/project';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { createLlmAgent, type Decider } from '@server/ai/agent';
import { decisionOutcomeReport, type DecisionOutcomeFlag } from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { decide, type DecideInput } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import type { Decision } from '@server/llm/schema';
import { callsOf, resetUsage } from '@server/llm/usage';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';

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

function sdkResponse(content: string, init?: RequestInit): Response {
  const isStream = typeof init?.body === 'string' && init.body.includes('"stream":true');
  const message = { content, reasoning_content: '不应采用的隐藏推理' };
  if (!isStream) return Response.json({ choices: [{ message }] });
  const frame = JSON.stringify({ choices: [{ delta: message }] });
  return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function decisionAgent(
  gameId: string,
  responder: (
    input: DecideInput,
    callIndex: number,
    init?: RequestInit,
  ) => Decision | Response | Promise<Response>,
): Decider {
  let index = 0;
  return createLlmAgent({
    gameId,
    mode: 'slaughter-side',
    decideFn: (config, input) =>
      decide(
        {
          ...config,
          fetchImpl: async (_url, init) => {
            const out = await responder(input, ++index, init);
            return out instanceof Response ? out : sdkResponse(JSON.stringify(out), init);
          },
        },
        input,
      ),
  });
}

/** 真实建局并推进到警上 2 号发言（种子 3、玩家 1、版本 26），经真实 /play 与 GET 核验。 */
async function setupSheriffSpeech(options: {
  phaseMs?: number;
  interruptSpeech: boolean;
  makeDecider: (gameId: string) => Decider;
}) {
  vi.stubEnv('HOWL_SHERIFF_SPEECH_MS', String(options.phaseMs ?? 120_000));
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const loop = new GameLoop({
    registry,
    channels,
    makeDecider: (id) => options.makeDecider(id),
    maxSteps: 1,
  });
  const app = buildApp({ store, bus, channels, loop, logger: false });
  vi.spyOn(console, 'error').mockImplementation(() => {});

  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat: 1 },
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
  const wolves = initState.seats.filter((s) => s.role === 'wolf');
  for (const { seat } of wolves) await apply({ type: 'WOLF_READY', seat, ts: Date.now() });
  for (const { seat } of wolves) {
    await apply({ type: 'WOLF_VOTE', seat, target: 'abstain', ts: Date.now() });
  }
  const seer = initState.seats.find((s) => s.role === 'seer');
  const witch = initState.seats.find((s) => s.role === 'witch');
  if (!seer || !witch) throw new Error('缺少神职');
  await apply({ type: 'SEER_CHECK', seat: seer.seat, target: 1, ts: Date.now() });
  await apply({ type: 'WITCH_ACT', seat: witch.seat, potion: 'none', ts: Date.now() });
  for (const { seat } of initState.seats) {
    await apply({ type: 'SHERIFF_SIGNUP', seat, run: seat === 2 || seat === 3, ts: Date.now() });
  }
  expect(registry.stateOf(record)).toMatchObject({ phase: 'DAY_SHERIFF_SPEECH', seq: 26 });

  let crashed = false;
  const orig = registry.submit.bind(registry);
  vi.spyOn(registry, 'submit').mockImplementation(async (s, rec, action, version, opts) => {
    if (options.interruptSpeech && !crashed && action.type === 'SPEECH' && action.seat === 2) {
      crashed = true;
      throw new Error('二号发言写入前中断');
    }
    return orig(s, rec, action, version, opts);
  });

  const url = `/api/games/${gameId}`;
  async function play(advanceMs = 0) {
    const res = await app.inject({ method: 'POST', url: `${url}/play`, headers });
    expect(res.statusCode).toBe(202);
    await vi.advanceTimersByTimeAsync(advanceMs);
    expect(loop.isRunning(gameId)).toBe(false);
    const current = await registry.getGame(gameId);
    if (!current) throw new Error('对局丢失');
    const viewRes = await app.inject({ method: 'GET', url, headers });
    expect(viewRes.statusCode).toBe(200);
    const { version, view } = viewRes.json<{ version: number; view: ProjectedContext }>();
    const state = registry.stateOf(current);
    expect(version).toBe(state.seq);
    return { record: current, state, view };
  }

  return { app, gameId, play, wasCrashed: () => crashed };
}

function expectSheriffOutcome(input: {
  gameId: string;
  record: GameRecord;
  state: ReturnType<GameRegistry['stateOf']>;
  view: ProjectedContext;
  expectedCalls: number;
  speechSeq: number;
  flags: DecisionOutcomeFlag[];
  degradedReason?: DegradationReason;
  adoptedText?: string;
  adoptedReason?: string;
  forbidden?: RegExp;
}) {
  const { gameId, record, state, view, expectedCalls, speechSeq, flags, degradedReason } = input;
  const degraded = degradedReason !== undefined;
  const degradedSeq = speechSeq + 1;

  expect(replay(record.events as never)).toEqual(state);
  expect(callsOf(gameId)).toHaveLength(expectedCalls);
  expect(callsOf(gameId).every((c) => c.seq === 26)).toBe(true);

  const reports = decisionOutcomeReport(gameId, record).filter((r) => r.seat === 2);
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    decisionSeq: 26,
    seat: 2,
    phase: 'DAY_SHERIFF_SPEECH',
    status: degraded ? 'degraded' : 'adopted',
    actionType: 'SPEECH',
    eventSeq: speechSeq,
    speechSeq,
    fallback: degraded,
    unknown: false,
    ...(degraded ? { reason: degradedReason, degradedSeq } : {}),
  });
  expect(reports[0]?.flags).toEqual(expect.arrayContaining(flags));
  expect(reports[0]?.flags).toHaveLength(flags.length);

  const speech = record.events.find((e) => e.seq === speechSeq && e.type === 'SHERIFF_SPEECH');
  expect(speech).toMatchObject({
    payload: degraded
      ? { seat: 2, text: '我先过。', speechSource: 'system' }
      : { seat: 2, text: input.adoptedText, speechSource: 'speaker' },
  });

  const notices = fallbackNotices(view, buildEventTimes(view), null);
  const streamFaults = committedMessages(record, state).filter((m) => m.type === 'degraded');
  const snapshot = buildReplaySnapshot(state, record.events, {
    gameId,
    seed: 3,
    finishedAt: Date.now(),
    playerSeat: 1,
  });
  const speechEntry = snapshot.timeline.find((t) => t.seq === speechSeq);

  if (degraded) {
    const label = DEGRADATION_REASON_LABELS[degradedReason];
    const faultEv = record.events.find((e) => e.seq === degradedSeq && e.type === 'DEGRADED');
    const shared = { seat: 2, phase: 'DAY_SHERIFF_SPEECH', reason: degradedReason, speechSeq };
    expect(faultEv).toMatchObject({
      visibleTo: 'public',
      payload: { ...shared, fallbackText: '我先过。' },
    });
    expect(streamFaults).toMatchObject([{ id: degradedSeq, ...shared, consecutive: 1 }]);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.summary).toContain(label);
    expect(notices[0]?.summary).toContain('系统代发');
    expect(notices[0]?.detail).toContain(label);
    expect(snapshot.degraded).toEqual([degradedSeq]);
    expect(snapshot.thoughts).toEqual([]);
    expect(speechEntry?.speechSource).toBe('system');
    expect(speechEntry?.degradedSeq).toBe(degradedSeq);
    expect(speechEntry?.evidence).toBeUndefined();
    const faultEntry = snapshot.timeline.find((t) => t.seq === degradedSeq);
    expect(faultEntry?.degradation).toMatchObject({
      ...shared,
      action: 'speech',
      reasonLabel: label,
      source: 'system',
      fallbackText: '我先过。',
    });
    expect(faultEntry?.text).toContain(label);
  } else {
    expect(notices).toEqual([]);
    expect(streamFaults).toEqual([]);
    expect(snapshot.degraded).toEqual([]);
    expect(speechEntry?.speechSource).toBe('speaker');
    expect(speechEntry?.evidence).toMatchObject({
      kind: 'speech',
      seat: 2,
      text: input.adoptedText,
      thoughtSeq: speechSeq + 1,
    });
    expect(snapshot.thoughts).toMatchObject([
      { seq: speechSeq + 1, seat: 2, reason: input.adoptedReason },
    ]);
  }
  if (input.forbidden) expect(JSON.stringify(snapshot)).not.toMatch(input.forbidden);
}

describe('CR-032 · 警上 2 号原话、单映射/引擎拒绝/两者皆有写前中断', () => {
  const engineOnly = {
    kind: 'engine-only' as const,
    calls: 2,
    speechSeq: 28,
    flags: ['engine-rejected', 'reselect'] as DecisionOutcomeFlag[],
  };
  const combos = [
    { kind: 'plain' as const, calls: 1, speechSeq: 27, flags: [] as DecisionOutcomeFlag[] },
    {
      kind: 'mapping-only' as const,
      calls: 2,
      speechSeq: 27,
      flags: ['mapping-rejected'] as DecisionOutcomeFlag[],
    },
    engineOnly,
    {
      kind: 'mapping-then-engine' as const,
      calls: 3,
      speechSeq: 28,
      flags: ['mapping-rejected', 'engine-rejected', 'reselect'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'engine-then-mapping' as const,
      calls: 3,
      speechSeq: 28,
      flags: ['mapping-rejected', 'engine-rejected', 'reselect'] as DecisionOutcomeFlag[],
    },
  ];
  const entries = [
    ...combos.flatMap((c) =>
      ([null, 3_999, 4_000, 4_001] as const).map((ms) => ({ ...c, ms, phaseMs: 120_000 })),
    ),
    { ...engineOnly, ms: 1_000, phaseMs: 1_000 },
  ];

  it.each(entries)(
    '$kind · 写前中断 $ms ms（阶段 $phaseMs ms），26 号实发不与结果分离',
    async ({ kind, calls, speechSeq, flags, ms, phaseMs }) => {
      const ctx = await setupSheriffSpeech({
        phaseMs,
        interruptSpeech: ms !== null,
        makeDecider: (gameId) =>
          decisionAgent(gameId, ({ selection }) => {
            if (kind === 'plain') {
              return { action: 'speak', speech: '已保存的原话', reason: '原话理由' };
            }
            if (kind === 'mapping-only') {
              return selection === 1
                ? { action: 'kill', target: 3, reason: '映射非法' }
                : { action: 'speak', speech: '已保存的原话', reason: '原话理由' };
            }
            if (kind === 'engine-only') {
              if (selection === 1) return { action: 'expose', reason: '引擎非法' };
              if (selection === 2) {
                return { action: 'speak', speech: '已保存的原话', reason: '原话理由' };
              }
              return { action: 'speak', speech: '多余发言', reason: '多余调用' };
            }
            if (kind === 'mapping-then-engine') {
              if (selection === 1) return { action: 'kill', target: 3, reason: '映射非法' };
              if (selection === 2) return { action: 'expose', reason: '引擎非法' };
              return { action: 'speak', speech: '已保存的原话', reason: '原话理由' };
            }
            if (selection === 1) return { action: 'expose', reason: '引擎非法' };
            if (selection === 2) return { action: 'kill', target: 3, reason: '映射非法' };
            return { action: 'speak', speech: '已保存的原话', reason: '原话理由' };
          }),
      });
      try {
        let out = await ctx.play();
        if (ms !== null) {
          expect(ctx.wasCrashed()).toBe(true);
          if (speechSeq === 28) expect(out.state.seq).toBe(27);
          await vi.advanceTimersByTimeAsync(ms);
          vi.stubEnv('LLM_TIMEOUT_MS', '30000');
          out = await ctx.play();
        }
        const expired = ms !== null && ms >= Math.min(phaseMs, 4_000);
        expectSheriffOutcome({
          gameId: ctx.gameId,
          ...out,
          expectedCalls: calls,
          speechSeq,
          flags: expired ? [...flags, 'fallback'] : flags,
          ...(expired
            ? {
                degradedReason: 'timeout',
                forbidden: /已保存的原话|原话理由|映射非法|引擎非法|多余发言/,
              }
            : {
                adoptedText: '已保存的原话',
                adoptedReason: '原话理由',
                forbidden: /映射非法|引擎非法|多余发言|不应采用的隐藏推理/,
              }),
        });
      } finally {
        await ctx.app.close();
      }
    },
  );
});

describe('CR-032 · 双非法、两次格式错与真正超时，正常和重进决定、原因、提示与复盘一致', () => {
  const cases = [
    {
      kind: 'double-mapping' as const,
      expectedCalls: 2,
      expectedReason: 'retry-fallback' as const,
      speechSeq: 27,
      flags: ['mapping-rejected', 'fallback'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'double-engine' as const,
      expectedCalls: 2,
      expectedReason: 'retry-fallback' as const,
      speechSeq: 29,
      flags: ['engine-rejected', 'reselect', 'fallback'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'double-format' as const,
      expectedCalls: 2,
      expectedReason: 'invalid-format' as const,
      speechSeq: 27,
      flags: ['fallback'] as DecisionOutcomeFlag[],
    },
    {
      kind: 'true-timeout' as const,
      expectedCalls: 1,
      expectedReason: 'timeout' as const,
      speechSeq: 27,
      flags: ['fallback'] as DecisionOutcomeFlag[],
    },
  ].flatMap((item) =>
    (item.kind === 'true-timeout'
      ? ([null, 0, 1] as const)
      : ([null, 3_999, 4_000, 4_001] as const)
    ).map((ms) => ({ ...item, ms })),
  );

  it.each(cases)(
    '$kind · 中断后推进 $ms ms，保持真实原因 $expectedReason 不被误改',
    async ({ kind, expectedCalls, expectedReason, speechSeq, flags, ms }) => {
      const ctx = await setupSheriffSpeech({
        interruptSpeech: ms !== null,
        makeDecider: (gameId) =>
          decisionAgent(gameId, (_input, callIndex, init) => {
            if (kind === 'double-mapping') {
              return { action: 'kill', target: 3, reason: `非法映射${callIndex}` };
            }
            if (kind === 'double-engine') {
              return { action: 'expose', reason: `非法自曝${callIndex}` };
            }
            if (kind === 'double-format') {
              return sdkResponse(callIndex === 1 ? '{not-json' : '{"action":"speak"}', init);
            }
            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                once: true,
              });
            });
          }),
      });
      try {
        let out = await ctx.play(kind === 'true-timeout' ? 4_000 : 0);
        if (ms !== null) {
          expect(ctx.wasCrashed()).toBe(true);
          await vi.advanceTimersByTimeAsync(ms);
          vi.stubEnv('LLM_TIMEOUT_MS', '30000');
          out = await ctx.play();
        }
        expectSheriffOutcome({
          gameId: ctx.gameId,
          ...out,
          expectedCalls,
          speechSeq,
          flags,
          degradedReason: expectedReason,
          forbidden: /非法映射|非法自曝|不应采用的隐藏推理/,
        });
      } finally {
        await ctx.app.close();
      }
    },
  );
});
