import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { DEGRADATION_REASON_LABELS } from '@shared/degradation';
import type { StreamMessage } from '@shared/stream';
import { fallbackNotices } from '@client/degradation';
import { initialStreamState, streamReducer } from '@client/use-stream';
import { createLlmAgent } from '@server/ai/agent';
import { decisionOutcomeReport, degradationStateFor } from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { HttpInputChannel } from '@server/channels/http';
import { ChannelRegistry } from '@server/channels/session';
import { SseOutputChannel } from '@server/channels/sse';
import { turnKey } from '@server/channels/turn';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { decide } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { project } from '@server/project';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';
import { modelAgent } from './orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_WOLF_CHAT_MS', '100000');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const wolves = [1, 4, 8] as const;

async function wolfTable(playerSeat: 1 | 8) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    seed: 3,
    mode: 'slaughter-side',
    aiMode: 'model',
    playerSeat,
  });
  const trace: string[] = [];
  const decide = modelAgent(gameId, ({ ctx, instruction, seq }) => {
    const seat = ctx.self.seat;
    trace.push(instruction === undefined ? 'chat' : 'ready');
    return instruction === undefined
      ? { action: 'chat', speech: `${seat} 号建议刀五，消息 ${seq}`, reason: `${seat} 号讨论` }
      : { action: 'ready', reason: `${seat} 号同意` };
  });
  async function latest() {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('对局丢失');
    return record;
  }
  const deps = {
    registry,
    session,
    gameId,
    decide,
    maxSteps: 1,
    wolfAiReady: 'model' as const,
    phaseTimers: DEFAULT_PHASE_TIMERS,
    output: { emit: vi.fn(), async flush() {} },
  };
  return { deps, store, latest, trace };
}

function expectWolfVote(record: GameRecord, order: number[], at: number, after = 0) {
  const events = record.events.filter((e) => e.seq > after);
  expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
  expect(
    record.applied.filter((a) => a.version >= after && a.type === 'WOLF_READY').map((a) => a.seat),
  ).toEqual(order);
  expect(events.filter((e) => e.type === 'WOLF_READY_MARKED').map((e) => e.payload)).toEqual(
    order.map((seat) => ({ seat })),
  );
  expect(events.filter((e) => e.type === 'PHASE_CHANGED')).toMatchObject([
    { ts: at, payload: { from: 'NIGHT_WOLF_CHAT', to: 'NIGHT_WOLVES' } },
  ]);
  // 真人和系统补位均不产生动机，每条模型动机都对应本夜真实采纳的动作。
  const adopted = record.applied.filter((a) => a.version >= after && a.seat !== record.playerSeat);
  expect(events.filter((e) => e.type === 'AI_THOUGHT')).toMatchObject(
    adopted.map(({ seat, type }) => ({
      visibleTo: `self:${seat}`,
      payload: {
        seat,
        decisionAction: type,
        reason: `${seat} 号${type === 'WOLF_READY' ? '同意' : '讨论'}`,
      },
    })),
  );
}

describe('C-454 · 狼聊准备只提交一次', () => {
  it.each([1, 8] as const)('%i 号 POST 准备已落盘，skip 只唤醒挂起的通道', async (seat) => {
    const { deps, store, latest, trace } = await wolfTable(seat);
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const app = buildApp({ store, bus, channels, logger: false });
    const { gameId, session, registry } = deps;
    const { input, output } = channels.forGame(gameId);
    const read = vi.spyOn(input, 'read');
    const turnGate = channels.turnFor(gameId);
    turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, seat), 'ready');
    try {
      const running = runGame({ ...deps, input, output, turnGate });
      await vi.advanceTimersByTimeAsync(31_000);
      const pending = read.mock.results.at(-1)?.value;
      expect(pending).toBeDefined();
      const ts = Date.now();
      const expectedVersion = registry.stateOf(await latest()).seq;
      const reply = await app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/actions`,
        headers: { cookie: `session=${session.id}` },
        payload: { expectedVersion, action: { type: 'WOLF_READY', ts, seat } },
      });
      expect(reply.statusCode).toBe(200);
      expect(reply.json()).toMatchObject({
        version: expectedVersion + 1,
        events: expect.arrayContaining([
          expect.objectContaining({ type: 'WOLF_READY_MARKED', payload: { seat } }),
        ]),
      });
      expect(await pending).toMatchObject({ kind: 'skip' });
      await running;
      expect(trace).toEqual(['chat', 'chat', 'ready', 'ready']);
      expectWolfVote(await latest(), [seat, ...wolves.filter((w) => w !== seat)], ts);
    } finally {
      input.close();
      await app.close();
    }
  });

  it.each([1, 8] as const)('%i 号只发一句，队友先准备，100 秒时只补玩家', async (seat) => {
    const { deps, latest } = await wolfTable(seat);
    const start = Date.now();
    const teammates = wolves.filter((w) => w !== seat);
    const ticks = [16_000, 99_999, 100_000];
    let spoke = false;
    await runGame({
      ...deps,
      input: {
        async read() {
          if (!spoke) {
            spoke = true;
            return { kind: 'speak', text: '我也建议刀五。' };
          }
          const next = ticks.shift();
          if (next === undefined) throw new Error('狼聊到期仍在等输入');
          const state = deps.registry.stateOf(await latest());
          expect(state.phase).toBe('NIGHT_WOLF_CHAT');
          expect(state.wolfReady ?? []).toEqual(Date.now() === start ? [] : teammates);
          vi.setSystemTime(start + next);
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
    });
    expect(ticks).toEqual([]);
    const record = await latest();
    expect(record.applied.filter((a) => a.type === 'WOLF_CHAT' && a.seat === seat)).toHaveLength(1);
    expectWolfVote(record, [...teammates, seat], start + 100_000);
  });
});

it.each([false, true])(
  'C-455 · 首夜玩家发言为 %s，次夜 8 号等到玩家准备后才给最终意见',
  async (spoke) => {
    const { deps, latest, trace } = await wolfTable(1);
    const { registry, session } = deps;
    async function play(action: Action) {
      const game = await latest();
      const result = await registry.submit(session, game, action, registry.stateOf(game).seq);
      if (!result.ok) throw new Error(result.code);
      expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    }
    const ts = Date.now();
    if (spoke) await play({ type: 'WOLF_CHAT', seat: 1, ts, text: '首夜先听意见' });
    for (const seat of wolves) await play({ type: 'WOLF_READY', seat, ts });
    for (const seat of wolves) await play({ type: 'WOLF_VOTE', seat, ts, target: 'abstain' });
    const { seats } = registry.stateOf(await latest());
    const seer = seats.find((s) => s.role === 'seer');
    const witch = seats.find((s) => s.role === 'witch');
    if (!seer || !witch) throw new Error('缺少神职');
    await play({ type: 'SEER_CHECK', seat: seer.seat, ts, target: 1 });
    await play({ type: 'WITCH_ACT', seat: witch.seat, ts, potion: 'none' });
    expect(registry.stateOf(await latest()).phase).toBe('DAY_SHERIFF_SIGNUP');
    vi.setSystemTime(ts + 45_000);
    await play({ type: 'SELF_EXPOSE', seat: 4, ts: Date.now() });
    const secondNight = registry.stateOf(await latest());
    expect(secondNight.phase).toBe('NIGHT_WOLF_CHAT');
    await runGame({
      ...deps,
      input: {
        async read() {
          expect(trace).toEqual(['chat']);
          trace.push('read');
          const state = registry.stateOf(await latest());
          expect(state.wolfReady ?? []).toEqual([]);
          return { kind: 'skip' };
        },
        close() {},
      },
    });
    expect(trace).toEqual(['chat', 'read', 'ready']);
    expectWolfVote(await latest(), [1, 8], ts + 45_000, secondNight.seq);
  },
);

describe('C-457 · 狼聊到点立即转狼票，只记录实际在途的故障', () => {
  const phaseTimers = { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 20_000 };
  it.each([
    { player: 1, spokeAt: 1_000, stalled: 8, stallAt: 16_000 },
    { player: 1, spokeAt: 19_999, stalled: 4, stallAt: 19_999 },
    { player: 8, spokeAt: 19_999, stalled: 1, stallAt: 19_999 },
  ] as const)(
    '$player 号在 $spokeAt 毫秒发言，$stalled 号的请求一直挂起',
    async ({ player, spokeAt, stalled, stallAt }) => {
      vi.stubEnv('HOWL_WOLF_CHAT_MS', '20000');
      vi.stubEnv('LLM_TIMEOUT_MS', '30000');
      const { deps, store, latest } = await wolfTable(player);
      const { gameId, session, registry } = deps;
      const start = Date.now();
      const end = start + phaseTimers.wolfChatMs;
      const sent: { seat: number; at: number; final: boolean }[] = [];
      const aborted: number[] = [];
      const agent = createLlmAgent({
        gameId,
        mode: 'slaughter-side',
        decideFn: (config, request) =>
          decide(
            {
              ...config,
              async fetchImpl(_url, init) {
                const seat = request.ctx.self.seat;
                const final = request.instruction !== undefined;
                const at = Date.now() - start;
                sent.push({ seat, at, final });
                if (seat === stalled && at >= stallAt) {
                  return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                      'abort',
                      () => {
                        aborted.push(Date.now());
                        reject(init.signal?.reason);
                      },
                      { once: true },
                    );
                  });
                }
                const content = JSON.stringify(
                  final
                    ? { action: 'ready', reason: `${seat} 号同意` }
                    : {
                        action: 'chat',
                        speech: `${seat} 号建议刀五，消息 ${request.seq}`,
                        reason: `${seat} 号讨论`,
                      },
                );
                return Response.json({ choices: [{ message: { content } }] });
              },
            },
            request,
          ),
      });
      const bus = new StreamBus();
      const channels = new ChannelRegistry(bus);
      const app = buildApp({ store, bus, channels, logger: false });
      const { input, output } = channels.forGame(gameId);
      const turnGate = channels.turnFor(gameId);
      turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, player), 'ready');
      const read = vi.spyOn(input, 'read');
      try {
        const running = runGame({ ...deps, input, output, turnGate, decide: agent, phaseTimers });
        await vi.advanceTimersByTimeAsync(spokeAt);
        const expectedVersion = registry.stateOf(await latest()).seq;
        const reply = await app.inject({
          method: 'POST',
          url: `/api/games/${gameId}/actions`,
          headers: { cookie: `session=${session.id}` },
          payload: {
            expectedVersion,
            action: { type: 'WOLF_CHAT', ts: Date.now(), seat: player, text: '刀五' },
          },
        });
        expect(reply.statusCode).toBe(200);
        await vi.advanceTimersByTimeAsync(19_999 - spokeAt);
        const final = spokeAt === 1_000;
        expect(sent.filter((s) => s.at >= stallAt)).toEqual(
          final
            ? [
                { seat: 4, at: stallAt, final },
                { seat: 8, at: stallAt, final },
              ]
            : [{ seat: stalled, at: stallAt, final }],
        );
        expect(aborted).toEqual([]);
        const reads = read.mock.calls.length;
        const requests = sent.length;
        await vi.advanceTimersByTimeAsync(1);
        const atDeadline = await latest();
        // 再走完原来的一次完整轮询，确认没有迟到的读写或请求。
        await vi.advanceTimersByTimeAsync(200);
        const { record } = await running;
        expect(sent).toHaveLength(requests);
        expect(aborted).toEqual([end]);
        expect(callsOf(gameId).filter((c) => !c.ok)).toMatchObject([
          { seat: stalled, failure: 'TIMEOUT', latencyMs: 20_000 - stallAt },
        ]);
        expect(record.events.filter((e) => e.type === 'DEGRADED')).toMatchObject([
          { ts: end, visibleTo: 'wolves', payload: { seat: stalled, phase: 'NIGHT_WOLF_CHAT' } },
        ]);
        expect(read).toHaveBeenCalledTimes(reads);
        expect(registry.stateOf(atDeadline).phase).toBe('NIGHT_WOLVES');
        expect(record.events).toEqual(atDeadline.events);
        const ready = record.events.filter((e) => e.type === 'WOLF_READY_MARKED');
        expect(ready.filter((e) => e.ts < end)).toMatchObject(
          final ? [{ ts: start + 16_000, payload: { seat: 4 } }] : [],
        );
        expect(ready.filter((e) => e.ts === end)).toHaveLength(final ? 2 : 3);
        expect(record.events.filter((e) => e.type === 'PHASE_CHANGED')).toMatchObject([
          { ts: end, payload: { from: 'NIGHT_WOLF_CHAT', to: 'NIGHT_WOLVES' } },
        ]);
        expect(record.events.some((e) => e.type === 'REJECTED')).toBe(false);
        expect(
          record.applied
            .filter((a) => a.type === 'WOLF_READY')
            .map((a) => a.seat)
            .sort(),
        ).toEqual(wolves);
        expect(record.events.filter((e) => e.type === 'AI_THOUGHT' && e.ts >= end)).toEqual([]);
      } finally {
        input.close();
        await app.close();
      }
    },
  );

  it('恢复时只剩 37 毫秒，输入等待不得超过余量', async () => {
    const { deps } = await wolfTable(1);
    const end = Date.now() + phaseTimers.wolfChatMs;
    vi.setSystemTime(end - 37);
    const input = new HttpInputChannel();
    const read = vi.spyOn(input, 'read');
    const running = runGame({ ...deps, input, phaseTimers });
    await vi.advanceTimersByTimeAsync(200);
    const { record } = await running;
    expect(read.mock.calls.map(([prompt]) => prompt.timeoutMs)).toEqual([37]);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    expect(record.events.filter((e) => e.type === 'PHASE_CHANGED')).toMatchObject([{ ts: end }]);
    expect(record.events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
  });
});

describe('C-480 · 狼聊失败原因、重选标记、取消与临界超时', () => {
  async function wolfChatSetup(playerSeat: 1 | 2) {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    const { gameId } = await registry.createGame(session, {
      seed: 3,
      mode: 'slaughter-side',
      aiMode: 'model',
      playerSeat,
    });
    const bus = new StreamBus();
    const frames: StreamMessage[] = [];
    let client = initialStreamState;
    bus.subscribe(gameId, (message) => {
      frames.push(message);
      client = streamReducer(client, message);
    });
    const output = new SseOutputChannel(bus, gameId);
    return { registry, session, gameId, frames, client: () => client, output };
  }

  it.each([
    {
      kind: 'double-kill' as const,
      expectedReason: 'retry-fallback' as const,
      expectMappingFlag: true,
      expectedCalls: 2,
    },
    {
      kind: 'reject-then-empty' as const,
      expectedReason: 'empty-content' as const,
      expectMappingFlag: true,
      expectedCalls: 3,
    },
    {
      kind: 'http-408' as const,
      expectedReason: 'timeout' as const,
      expectMappingFlag: false,
      expectedCalls: 1,
    },
    {
      kind: 'reject-then-408' as const,
      expectedReason: 'timeout' as const,
      expectMappingFlag: true,
      expectedCalls: 2,
    },
    {
      kind: 'empty' as const,
      expectedReason: 'empty-content' as const,
      expectMappingFlag: false,
      expectedCalls: 2,
    },
    {
      kind: 'adopted' as const,
      expectedReason: null,
      expectMappingFlag: false,
      expectedCalls: 1,
    },
    {
      kind: 'reject-then-adopted' as const,
      expectedReason: null,
      expectMappingFlag: true,
      expectedCalls: 2,
    },
  ])(
    '种子 3 狼聊场景 $kind：账本、实时、普通页与复盘分类一致，拒绝标志不替代最终原因',
    async ({ kind, expectedReason, expectMappingFlag, expectedCalls }) => {
      const { registry, session, gameId, frames, client, output } = await wolfChatSetup(1);
      let seat4Calls = 0;
      const agent = createLlmAgent({
        gameId,
        mode: 'slaughter-side',
        decideFn: (config, request) =>
          decide(
            {
              ...config,
              async fetchImpl() {
                const seat = request.ctx.self.seat;
                const final = request.instruction !== undefined;
                if (seat === 4 && !final) {
                  seat4Calls += 1;
                  if (kind === 'double-kill') {
                    return Response.json({
                      choices: [
                        {
                          message: {
                            content: JSON.stringify({
                              action: 'kill',
                              target: 2,
                              reason: '未采纳的击杀理由',
                            }),
                          },
                        },
                      ],
                    });
                  }
                  if (kind === 'reject-then-empty') {
                    if (seat4Calls === 1) {
                      return Response.json({
                        choices: [
                          {
                            message: {
                              content: JSON.stringify({
                                action: 'kill',
                                target: 2,
                                reason: '未采纳的击杀理由',
                              }),
                            },
                          },
                        ],
                      });
                    }
                    return Response.json({ choices: [{ message: { content: '' } }] });
                  }
                  if (kind === 'http-408') {
                    return Response.json(
                      { error: { message: 'RAW-408-DIAG-SECRET' } },
                      { status: 408 },
                    );
                  }
                  if (kind === 'reject-then-408') {
                    if (seat4Calls === 1) {
                      return Response.json({
                        choices: [
                          {
                            message: {
                              content: JSON.stringify({
                                action: 'kill',
                                target: 2,
                                reason: '未采纳的击杀理由',
                              }),
                            },
                          },
                        ],
                      });
                    }
                    return Response.json(
                      { error: { message: 'RAW-408-DIAG-SECRET' } },
                      { status: 408 },
                    );
                  }
                  if (kind === 'empty') {
                    return Response.json({ choices: [{ message: { content: '' } }] });
                  }
                  if (kind === 'reject-then-adopted' && seat4Calls === 1) {
                    return Response.json({
                      choices: [
                        {
                          message: {
                            content: JSON.stringify({
                              action: 'kill',
                              target: 2,
                              reason: '未采纳的击杀理由',
                            }),
                          },
                        },
                      ],
                    });
                  }
                  return Response.json({
                    choices: [
                      {
                        message: {
                          content: JSON.stringify({
                            action: 'chat',
                            speech: '4 号建议先刀 2 号',
                            reason: '4 号有效讨论',
                          }),
                        },
                      },
                    ],
                  });
                }
                const content = JSON.stringify(
                  final
                    ? { action: 'ready', reason: `${seat} 号同意` }
                    : {
                        action: 'chat',
                        speech: `${seat} 号建议刀 5 号，消息 ${request.seq}`,
                        reason: `${seat} 号正常讨论`,
                      },
                );
                return Response.json({ choices: [{ message: { content } }] });
              },
            },
            request,
          ),
      });

      const { record } = await runGame({
        registry,
        session,
        gameId,
        decide: agent,
        output,
        maxSteps: 1,
        wolfAiReady: 'model',
        phaseTimers: DEFAULT_PHASE_TIMERS,
        input: {
          async read() {
            return { kind: 'skip' };
          },
          close() {},
        },
      });

      expect(seat4Calls).toBe(expectedCalls);
      const endState = registry.stateOf(record);
      expect(endState.phase).toBe('NIGHT_WOLVES');

      const reports = decisionOutcomeReport(gameId, record).filter((r) => r.seat === 4);
      const openingReport = reports[0];
      expect(openingReport).toBeDefined();
      const seat4Degraded = record.events.filter(
        (e) => e.type === 'DEGRADED' && (e.payload as { seat: number }).seat === 4,
      );
      const view = project({ state: endState, events: record.events, observer: 1, pending: null });
      const notices = fallbackNotices(view, new Map(), client().latestFallback);
      const snapshot = buildReplaySnapshot(endState, record.events, {
        gameId,
        seed: 3,
        finishedAt: Date.now(),
        playerSeat: 1,
      });

      if (expectedReason === null) {
        expect(seat4Degraded).toHaveLength(0);
        expect(frames.filter((m) => m.type === 'degraded')).toEqual([]);
        expect(notices).toEqual([]);
        expect(snapshot.degraded).toEqual([]);
        expect(openingReport).toMatchObject({
          status: 'adopted',
          actionType: 'WOLF_CHAT',
          fallback: false,
          unknown: false,
        });
        expect(openingReport?.flags).toEqual(expectMappingFlag ? ['mapping-rejected'] : []);
        expect(JSON.stringify(snapshot.thoughts)).toContain('4 号有效讨论');
        expect(JSON.stringify(snapshot.thoughts)).not.toContain('未采纳的击杀理由');
        return;
      }

      const label = DEGRADATION_REASON_LABELS[expectedReason];
      expect(seat4Degraded).toHaveLength(1);
      expect(seat4Degraded[0]).toMatchObject({
        visibleTo: 'wolves',
        payload: { seat: 4, phase: 'NIGHT_WOLF_CHAT', reason: expectedReason },
      });

      // 账本：拒绝标志与最终原因分开保存，不相互覆盖。
      expect(openingReport).toMatchObject({
        status: 'degraded',
        phase: 'NIGHT_WOLF_CHAT',
        reason: expectedReason,
        degradedSeq: seat4Degraded[0]?.seq,
        fallback: true,
        unknown: false,
      });
      expect(openingReport?.flags).toContain('fallback');
      if (expectMappingFlag) expect(openingReport?.flags).toContain('mapping-rejected');
      else expect(openingReport?.flags).not.toContain('mapping-rejected');

      // 实时流与续传一致。
      for (const streamFrames of [frames, committedMessages(record, endState)]) {
        expect(streamFrames.filter((m) => m.type === 'degraded')).toMatchObject([
          {
            id: seat4Degraded[0]?.seq,
            seat: 4,
            phase: 'NIGHT_WOLF_CHAT',
            reason: expectedReason,
            consecutive: 1,
          },
        ]);
      }

      // 普通页：白话提示与默认动作文案，无技术诊断或原始错误。
      expect(notices).toHaveLength(1);
      expect(notices[0]?.summary).toContain(label);
      expect(notices[0]?.summary).toContain('系统执行默认动作');
      expect(notices[0]?.detail).toContain(label);
      expect(JSON.stringify(notices)).not.toMatch(/RAW-408|408|retry-fallback|mapping-rejected/);
      expect(JSON.stringify(view.privateEvents)).not.toContain('chatSeenThrough');

      // 复盘：按最终实际原因归类，不带未采纳理由与技术诊断。
      expect(snapshot.degraded).toContain(seat4Degraded[0]?.seq);
      const timelineFault = snapshot.timeline.find((e) => e.seq === seat4Degraded[0]?.seq);
      expect(timelineFault?.degradation).toMatchObject({
        seat: 4,
        action: 'action',
        phase: 'NIGHT_WOLF_CHAT',
        reason: expectedReason,
        reasonLabel: label,
      });
      expect(timelineFault?.text).toContain(label);
      expect(JSON.stringify(snapshot)).not.toMatch(/RAW-408|未采纳的击杀理由/);
    },
  );

  it.each([false, true])(
    '种子 3 狼聊取消（先拒绝=%s）：保留取消与拒绝标记，不计降级，仍按规则推进',
    async (rejectFirst) => {
      const { registry, session, gameId, frames, client, output } = await wolfChatSetup(1);
      const { record } = await runGame({
        registry,
        session,
        gameId,
        output,
        maxSteps: 1,
        wolfAiReady: 'model',
        phaseTimers: DEFAULT_PHASE_TIMERS,
        decide: async ({ seat, instruction }) => {
          if (seat === 4 && instruction === undefined) {
            return {
              action: undefined,
              cancelled: true,
              ...(rejectFirst ? { mappingRejected: true } : {}),
            };
          }
          if (seat === 8 && instruction !== undefined) {
            return { action: undefined, cancelled: true };
          }
          if (instruction !== undefined) {
            return { action: { type: 'WOLF_READY', ts: Date.now(), seat: seat as never } };
          }
          return {
            action: {
              type: 'WOLF_CHAT',
              ts: Date.now(),
              seat: seat as never,
              text: `${seat} 号建议刀 5 号`,
            },
          };
        },
        input: {
          async read() {
            return { kind: 'skip' };
          },
          close() {},
        },
      });

      const endState = registry.stateOf(record);
      expect(endState.phase).toBe('NIGHT_WOLVES');
      expect(record.events.filter((e) => e.type === 'DEGRADED')).toEqual([]);
      expect(frames.filter((m) => m.type === 'degraded')).toEqual([]);
      const view = project({ state: endState, events: record.events, observer: 1, pending: null });
      expect(fallbackNotices(view, new Map(), client().latestFallback)).toEqual([]);

      const reports = decisionOutcomeReport(gameId, record);
      const cancelledRow = reports.find((r) => r.seat === 4 && r.status === 'cancelled');
      expect(cancelledRow).toMatchObject({
        seat: 4,
        day: 1,
        phase: 'NIGHT_WOLF_CHAT',
        status: 'cancelled',
        fallback: false,
        unknown: false,
      });
      expect(cancelledRow?.flags).toContain('cancelled');
      if (rejectFirst) expect(cancelledRow?.flags).toContain('mapping-rejected');

      const seat8Ready = record.events.find(
        (e) => e.type === 'WOLF_READY_MARKED' && (e.payload as { seat: number }).seat === 8,
      );
      const seat8Cancelled = reports.find((r) => r.seat === 8 && r.status === 'cancelled');
      expect(seat8Cancelled).toMatchObject({
        seat: 8,
        day: 1,
        phase: 'NIGHT_WOLF_CHAT',
        status: 'cancelled',
        actionType: 'WOLF_READY',
        eventSeq: seat8Ready?.seq,
        fallback: false,
        unknown: false,
      });
      expect(seat8Cancelled?.flags).toEqual(['cancelled']);
      expect(degradationStateFor(record, 1, endState)).toEqual({
        consecutive: 0,
        total: 0,
        warned: false,
      });
    },
  );

  it('种子 3 临界超时区分未发请求与已收响应，且好人视角不泄漏狼聊故障', async () => {
    const phaseTimers = { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 20_000 };
    vi.stubEnv('HOWL_WOLF_CHAT_MS', '20000');

    // A：未发请求即到达阶段截止 → 0 请求、0 DEGRADED、0 账本降级。
    const unsent = await wolfChatSetup(1);
    const unsentStart = Date.now();
    let unsentFetches = 0;
    const unsentAgent = createLlmAgent({
      gameId: unsent.gameId,
      mode: 'slaughter-side',
      decideFn: (config, request) =>
        decide(
          {
            ...config,
            async fetchImpl() {
              unsentFetches += 1;
              const content = JSON.stringify({ action: 'ready', reason: 'r' });
              return Response.json({ choices: [{ message: { content } }] });
            },
          },
          request,
        ),
    });
    vi.setSystemTime(unsentStart + phaseTimers.wolfChatMs);
    const unsentResult = await runGame({
      registry: unsent.registry,
      session: unsent.session,
      gameId: unsent.gameId,
      decide: unsentAgent,
      output: unsent.output,
      maxSteps: 1,
      wolfAiReady: 'model',
      phaseTimers,
      input: {
        async read() {
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
    });
    expect(unsentFetches).toBe(0);
    expect(callsOf(unsent.gameId)).toEqual([]);
    expect(unsentResult.record.events.filter((e) => e.type === 'DEGRADED')).toEqual([]);
    expect(decisionOutcomeReport(unsent.gameId, unsentResult.record)).toEqual([]);
    expect(unsent.registry.stateOf(unsentResult.record).phase).toBe('NIGHT_WOLVES');

    // B：已发请求并在截止临界收到响应（先拒绝一次击杀，再于截止点返回 200）→ 不采用迟到回复，记 timeout 且保留 mapping-rejected。
    // 同时以好人视角（playerSeat = 2）核对权限隔离与复盘一致。
    const boundary = await wolfChatSetup(2);
    const bStart = Date.now();
    const bEnd = bStart + phaseTimers.wolfChatMs;
    let seat1Calls = 0;
    const boundaryAgent = createLlmAgent({
      gameId: boundary.gameId,
      mode: 'slaughter-side',
      decideFn: (config, request) =>
        decide(
          {
            ...config,
            async fetchImpl() {
              const seat = request.ctx.self.seat;
              if (seat === 1 && request.instruction === undefined) {
                seat1Calls += 1;
                if (seat1Calls === 1) {
                  return Response.json({
                    choices: [
                      {
                        message: {
                          content: JSON.stringify({
                            action: 'kill',
                            target: 2,
                            reason: '非法击杀',
                          }),
                        },
                      },
                    ],
                  });
                }
                // 第二次请求发出后，响应在截止点到达。
                vi.setSystemTime(bEnd);
                return Response.json({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          action: 'chat',
                          speech: '迟到的狼聊不能落盘',
                          reason: '迟到理由',
                        }),
                      },
                    },
                  ],
                });
              }
              return Response.json({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        action: 'chat',
                        speech: `${seat} 号开场`,
                        reason: `${seat} 号理由`,
                      }),
                    },
                  },
                ],
              });
            },
          },
          request,
        ),
    });

    const boundaryResult = await runGame({
      registry: boundary.registry,
      session: boundary.session,
      gameId: boundary.gameId,
      decide: boundaryAgent,
      output: boundary.output,
      maxSteps: 1,
      wolfAiReady: 'model',
      phaseTimers,
      input: {
        async read() {
          return { kind: 'skip' };
        },
        close() {},
      },
    });

    const bRecord = boundaryResult.record;
    const bState = boundary.registry.stateOf(bRecord);
    expect(bState.phase).toBe('NIGHT_WOLVES');
    expect(seat1Calls).toBe(2);
    expect(JSON.stringify(bRecord.events)).not.toContain('迟到的狼聊不能落盘');
    expect(JSON.stringify(bRecord.events)).not.toContain('迟到理由');

    const bFaults = bRecord.events.filter((e) => e.type === 'DEGRADED');
    expect(bFaults).toHaveLength(1);
    expect(bFaults[0]).toMatchObject({
      visibleTo: 'wolves',
      payload: { seat: 1, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
    });

    // 账本：拒绝标志不替代最终原因 timeout。
    const seat1Report = decisionOutcomeReport(boundary.gameId, bRecord).find((r) => r.seat === 1);
    expect(seat1Report).toMatchObject({
      seat: 1,
      phase: 'NIGHT_WOLF_CHAT',
      status: 'degraded',
      reason: 'timeout',
      degradedSeq: bFaults[0]?.seq,
      fallback: true,
      unknown: false,
    });
    expect(seat1Report?.flags).toEqual(expect.arrayContaining(['mapping-rejected', 'fallback']));

    // 权限隔离：2 号好人看不到狼聊实时/普通页故障，1 号狼人能看到「等待超时」。
    expect(boundary.frames.filter((m) => m.type === 'degraded')).toEqual([]);
    expect(committedMessages(bRecord, bState).filter((m) => m.type === 'degraded')).toEqual([]);
    const villagerView = project({
      state: bState,
      events: bRecord.events,
      observer: 2,
      pending: null,
    });
    expect(fallbackNotices(villagerView, new Map(), boundary.client().latestFallback)).toEqual([]);
    const wolfView = project({ state: bState, events: bRecord.events, observer: 1, pending: null });
    const wolfNotices = fallbackNotices(wolfView, new Map(), null);
    expect(wolfNotices).toHaveLength(1);
    expect(wolfNotices[0]?.summary).toContain('等待超时');

    // 复盘：按最终实际原因记录等待超时。
    const bSnapshot = buildReplaySnapshot(bState, bRecord.events, {
      gameId: boundary.gameId,
      seed: 3,
      finishedAt: Date.now(),
      playerSeat: 2,
    });
    expect(bSnapshot.timeline.find((e) => e.seq === bFaults[0]?.seq)?.degradation).toMatchObject({
      seat: 1,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'timeout',
      reasonLabel: '等待超时',
    });
  });
});
