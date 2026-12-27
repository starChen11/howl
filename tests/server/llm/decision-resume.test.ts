import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import * as diagnostics from '@server/diagnostics';
import { GameLoop } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage, usageDetailsOf, usageOf } from '@server/llm/usage';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';
import { modelAgent } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const seats = [2, 3, 8];
const order = [3, 8, 2];
const reason = (seat: number, target: number) => `私密判断-${seat}-投${target}`;
const privateData = /私密判断|先刀五|WOLF_VOTE|WOLF_CHAT|AI_THOUGHT|"target":(?:5|9)\b/;
const privateVote = /私密判断|"target":(?:5|9)\b/;

describe('C-461 · 模型狼票都已返回，首笔写入前后中断', () => {
  it.each([
    { path: '不中断', resumeMs: null, phaseMs: 20_000, saved: 0, expired: false },
    { path: '首票落盘前中断', resumeMs: 100, phaseMs: 20_000, saved: 0, expired: false },
    { path: '首票落盘后中断', resumeMs: 100, phaseMs: 20_000, saved: 1, expired: false },
    { path: '模型截止前 1 毫秒', resumeMs: 3_999, phaseMs: 20_000, saved: 0, expired: false },
    { path: '模型预算到期', resumeMs: 4_000, phaseMs: 20_000, saved: 0, expired: true },
    { path: '狼票阶段到期', resumeMs: 2_000, phaseMs: 2_000, saved: 0, expired: true },
  ])('$path，原选择只交付一次，过期改用弃权', async ({ resumeMs, phaseMs, saved, expired }) => {
    vi.stubEnv('HOWL_WOLF_VOTE_MS', String(phaseMs));
    const logs = vi.spyOn(diagnostics, 'logGame').mockImplementation(() => {});
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const sent: number[] = [];
    const makeDecider = vi.fn((gameId: string) =>
      modelAgent(gameId, ({ ctx }) => {
        if (ctx.pending === 'chat') return { action: 'chat', speech: '先刀五', reason: '首夜意见' };
        if (ctx.pending !== 'wolf-vote') throw new Error('不应请求后续阶段');
        const seat = ctx.self.seat;
        const target = sent.includes(seat) ? 9 : 5;
        sent.push(seat);
        return { action: 'kill', target, reason: reason(seat, target) };
      }),
    );
    // 连续推进需要一步讨论和三步狼票。重开后只补尚未写入的票。
    const loop = new GameLoop({
      registry,
      channels,
      makeDecider,
      maxSteps: resumeMs === null ? 4 : 3 - saved,
    });
    const app = buildApp({ store, bus, channels, loop, logger: false });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const interrupted = new Error('模拟第一张狼票交付中断');
    let stopped = false;
    const submit = registry.submit.bind(registry);
    const submissions = vi
      .spyOn(registry, 'submit')
      .mockImplementation(async (session, record, action, version) => {
        if (resumeMs !== null && !stopped && action.type === 'WOLF_VOTE') {
          stopped = true;
          if (saved) await submit(session, record, action, version);
          throw interrupted;
        }
        return submit(session, record, action, version);
      });
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/games',
        payload: { seed: 20_261_117, mode: 'slaughter-side', aiMode: 'model', playerSeat: 1 },
      });
      expect(created.statusCode).toBe(201);
      const { gameId } = created.json<{ gameId: string }>();
      const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] };
      const url = `/api/games/${gameId}`;
      async function play() {
        const started = await app.inject({ method: 'POST', url: `${url}/play`, headers });
        expect(started.statusCode).toBe(202);
        await vi.advanceTimersByTimeAsync(0);
        expect(loop.isRunning(gameId)).toBe(false);
        const record = await registry.getGame(gameId);
        if (!record) throw new Error('对局丢失');
        const view = await app.inject({ method: 'GET', url, headers });
        expect(view.statusCode).toBe(200);
        expect(view.json()).toMatchObject({ version: registry.stateOf(record).seq });
        expect(view.body).not.toMatch(privateData);
        const usage = [callsOf(gameId), usageOf(gameId), usageDetailsOf(gameId)];
        expect(JSON.stringify(usage)).not.toMatch(privateData);
        return record;
      }
      const start = Date.now();
      let record = await play();
      if (resumeMs !== null) {
        expect(error).toHaveBeenCalledWith('[game-loop] 推进失败', gameId, interrupted);
        expect(registry.stateOf(record)).toMatchObject({ phase: 'NIGHT_WOLVES', seq: 11 + saved });
        expect(record.events.filter((e) => e.type === 'WOLF_VOTE_CAST')).toHaveLength(saved);
        expect(record.applied.filter((a) => a.type === 'WOLF_VOTE')).toHaveLength(saved);
        if (!saved) {
          expect(JSON.stringify(record)).not.toMatch(privateVote);
          const otherLogs = logs.mock.calls.filter(([, kind]) => kind !== 'llm-decision');
          expect(JSON.stringify(otherLogs)).not.toMatch(privateVote);
        }
        expect(sent.slice().sort()).toEqual(seats);
        vi.setSystemTime(start + resumeMs);
        // 加长新配置也不能为上一次调用续期。
        vi.stubEnv('LLM_TIMEOUT_MS', '30000');
        record = await play();
      }
      expect(error).toHaveBeenCalledTimes(resumeMs === null ? 0 : 1);
      expect(makeDecider).toHaveBeenCalledTimes(resumeMs === null ? 1 : 2);
      expect.soft(sent.slice().sort()).toEqual(seats);
      const calls = callsOf(gameId)
        .filter((m) => m.seq >= 11)
        .map(({ seat, seq, selection, attempt, ok }) => ({ seat, seq, selection, attempt, ok }))
        .sort((a, b) => a.seat - b.seat);
      expect
        .soft(calls)
        .toEqual(seats.map((seat) => ({ seat, seq: 11, selection: 1, attempt: 1, ok: true })));
      // 保留原有服务端诊断。恢复时不得重复记录未交付的选择，或把选择写进其他日志。
      const decisions = logs.mock.calls.filter(
        ([, kind, data]) => kind === 'llm-decision' && data.phase === 'NIGHT_WOLVES',
      );
      expect.soft(decisions.map(([, , data]) => data.seat).sort()).toEqual(seats);
      const otherLogs = logs.mock.calls.filter(
        ([, kind]) => !['llm-decision', 'action', 'events'].includes(kind),
      );
      expect(JSON.stringify(otherLogs)).not.toMatch(privateVote);
      const attempts = submissions.mock.calls.flatMap(([, , a]) =>
        a.type === 'WOLF_VOTE' ? [a.seat] : [],
      );
      expect(attempts).toEqual(resumeMs !== null && !saved ? [order[0], ...order] : order);
      expect(registry.stateOf(record).phase).toBe('NIGHT_SEER');
      expect(record.applied.filter((a) => a.type === 'WOLF_VOTE').map((a) => a.seat)).toEqual(
        order,
      );
      const { events } = record;
      expect(events.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject(
        order.map((seat, index) => ({
          visibleTo: 'wolves',
          ts: start + (index < saved ? 0 : (resumeMs ?? 0)),
          payload: { seat, target: expired ? 'abstain' : 5, confirmed: true },
        })),
      );
      expect(events.filter((e) => e.type === 'WOLF_KILL_CHOSEN')).toMatchObject(
        expired ? [] : [{ payload: { target: 5 } }],
      );
      expect(events.filter((e) => e.type === 'REJECTED')).toEqual([]);
      expect(events.filter((e) => e.type === 'DEGRADED')).toMatchObject(
        expired
          ? order.map((seat) => ({ visibleTo: 'wolves', payload: { seat, phase: 'NIGHT_WOLVES' } }))
          : [],
      );
      const thoughts = events.filter(
        (e) =>
          e.type === 'AI_THOUGHT' &&
          (e.payload as GameEventMap['AI_THOUGHT']).phase === 'NIGHT_WOLVES',
      );
      expect(thoughts).toMatchObject(
        expired
          ? []
          : order.slice(saved).map((seat) => ({
              visibleTo: `self:${seat}`,
              payload: { seat, decisionAction: 'WOLF_VOTE', target: 5, reason: reason(seat, 5) },
            })),
      );
    } finally {
      await app.close();
    }
  });
});

describe('CR-032 · 真实 /play 入口狼聊最终表态写入前中断重进', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });

  type CrashAction = { type: string; seat?: number; text?: string };

  async function wolfChatHarness(options: {
    playerSeat: 1 | 2;
    wolfChatMs: number;
    answer: Parameters<typeof modelAgent>[1];
    shouldCrash: (action: CrashAction) => boolean;
  }) {
    vi.stubEnv('HOWL_WOLF_CHAT_MS', String(options.wolfChatMs));
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const loop = new GameLoop({
      registry,
      channels,
      makeDecider: (id) => modelAgent(id, options.answer),
      maxSteps: 1,
    });
    const app = buildApp({ store, bus, channels, loop, logger: false });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let crashed = false;
    const orig = registry.submit.bind(registry);
    vi.spyOn(registry, 'submit').mockImplementation(async (s, rec, action, ver, opts) => {
      if (!crashed && options.shouldCrash(action as CrashAction)) {
        crashed = true;
        throw new Error('狼聊最终表态写入前中断');
      }
      return orig(s, rec, action, ver, opts);
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat: options.playerSeat },
    });
    expect(created.statusCode).toBe(201);
    const { gameId } = created.json<{ gameId: string }>();
    const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] };
    const url = `/api/games/${gameId}`;
    const play = async () => {
      const res = await app.inject({ method: 'POST', url: `${url}/play`, headers });
      expect(res.statusCode).toBe(202);
      await vi.advanceTimersByTimeAsync(0);
    };
    const postAction = async (action: Record<string, unknown>) => {
      const cur = await registry.getGame(gameId);
      if (!cur) throw new Error('对局丢失');
      const res = await app.inject({
        method: 'POST',
        url: `${url}/actions`,
        headers,
        payload: { expectedVersion: registry.stateOf(cur).seq, action },
      });
      expect(res.statusCode).toBe(200);
    };
    const readView = async () => {
      expect(loop.isRunning(gameId)).toBe(false);
      const record = await registry.getGame(gameId);
      if (!record) throw new Error('对局丢失');
      const state = registry.stateOf(record);
      expect(state.phase).toBe('NIGHT_WOLVES');
      expect(replay(record.events as never)).toEqual(state);
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(200);
      const { version, view } = res.json<{ version: number; view: ProjectedContext }>();
      expect(version).toBe(state.seq);
      const snapshot = buildReplaySnapshot(state, record.events, {
        gameId,
        seed: 3,
        finishedAt: Date.now(),
        playerSeat: options.playerSeat,
      });
      return { record, state, view, snapshot };
    };
    const verify = async (exp: {
      actor: 1 | 4;
      callIndex: number;
      expectedSeats: number[];
      expectedTexts: string[];
      adoptedAction: 'WOLF_READY' | 'WOLF_CHAT';
      expired: boolean;
      viewerIsWolf: boolean;
    }) => {
      const { record, state, view, snapshot } = await readView();
      const calls = callsOf(gameId);
      expect(calls.map((c) => c.seat)).toEqual(exp.expectedSeats);
      const texts = record.events
        .filter((e) => e.type === 'WOLF_CHAT_POSTED')
        .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
      expect(texts).toEqual(exp.expectedTexts);
      const faults = record.events.filter((e) => e.type === 'DEGRADED');
      const faultPayload = { seat: exp.actor, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' };
      expect(faults).toMatchObject(
        exp.expired ? [{ visibleTo: 'wolves', payload: faultPayload }] : [],
      );
      const readyEv = record.events.find(
        (e) =>
          e.type === 'WOLF_READY_MARKED' &&
          (e.payload as GameEventMap['WOLF_READY_MARKED']).seat === exp.actor,
      );
      const rows = decisionOutcomeReport(gameId, record).filter((r) => r.seat === exp.actor);
      expect(rows.some((r) => r.unknown)).toBe(false);
      expect(rows.find((r) => r.decisionSeq === calls[exp.callIndex]?.seq)).toMatchObject(
        exp.expired
          ? {
              status: 'degraded',
              reason: 'timeout',
              actionType: 'WOLF_READY',
              eventSeq: readyEv?.seq,
              degradedSeq: faults[0]?.seq,
              fallback: true,
              unknown: false,
            }
          : { status: 'adopted', actionType: exp.adoptedAction, fallback: false, unknown: false },
      );
      const notices = fallbackNotices(view, buildEventTimes(view), null);
      const streamDegraded = committedMessages(record, state).filter((m) => m.type === 'degraded');
      if (exp.viewerIsWolf && exp.expired) {
        expect(streamDegraded).toMatchObject([
          { id: faults[0]?.seq, ...faultPayload, consecutive: 1 },
        ]);
        expect(notices).toHaveLength(1);
        expect(notices[0]?.summary).toContain('等待超时');
        expect(notices[0]?.detail).toMatch(/^第 1 夜 · .*等待超时/);
      } else {
        expect(notices).toEqual([]);
        expect(streamDegraded).toEqual([]);
        if (!exp.viewerIsWolf) {
          expect(JSON.stringify(view)).not.toMatch(/先刀五|补一句刀七|改刀九|DEGRADED/);
        }
      }
      expect(snapshot.degraded).toEqual(faults.map((e) => e.seq));
      expect(JSON.stringify(snapshot)).not.toMatch(/改刀九|不应触发的新刀口/);
      if (exp.expired) {
        const entry = snapshot.timeline.find((t) => t.seq === faults[0]?.seq);
        expect(entry?.degradation).toMatchObject({
          ...faultPayload,
          action: 'action',
          reasonLabel: '等待超时',
        });
      }
    };
    return {
      app,
      gameId,
      headers,
      url,
      play,
      postAction,
      readView,
      verify,
      crashed: () => crashed,
    };
  }

  it.each([
    { label: '最终准备未断', act: 'ready' as const, ms: null },
    { label: '最终准备 3999ms', act: 'ready' as const, ms: 3_999 },
    { label: '最终准备 4000ms', act: 'ready' as const, ms: 4_000 },
    { label: '最终准备 4001ms', act: 'ready' as const, ms: 4_001 },
    { label: '最终准备阶段到期', act: 'ready' as const, ms: 10_000 },
    { label: '最终发言 3999ms', act: 'chat' as const, ms: 3_999 },
    { label: '最终发言 4000ms', act: 'chat' as const, ms: 4_000 },
    { label: '最终发言 4001ms', act: 'chat' as const, ms: 4_001 },
  ])('种子 3 玩家 2（非狼）· 1 号$label，到期不从 6 次变 7 次', async ({ act, ms }) => {
    let afterCrash = false;
    const h = await wolfChatHarness({
      playerSeat: 2,
      wolfChatMs: 10_000,
      answer: ({ ctx, instruction }) => {
        const seat = ctx.self.seat;
        if (instruction === undefined) {
          return seat === 1
            ? { action: 'chat', speech: '先刀五', reason: '首夜开场' }
            : { action: 'ready', reason: '开场暂不发言' };
        }
        if (seat !== 1) return { action: 'ready', reason: `${seat}号最终准备` };
        if (afterCrash) return { action: 'chat', speech: '改刀九', reason: '不应触发的新刀口' };
        return act === 'ready'
          ? { action: 'ready', reason: '一号最终准备' }
          : { action: 'chat', speech: '补一句刀七', reason: '一号补充原话' };
      },
      shouldCrash: (a) =>
        ms !== null &&
        ((act === 'ready' && a.type === 'WOLF_READY' && a.seat === 1) ||
          (act === 'chat' && a.type === 'WOLF_CHAT' && a.seat === 1 && a.text === '补一句刀七')),
    });
    try {
      await h.play();
      if (ms !== null) {
        expect(h.crashed()).toBe(true);
        expect(callsOf(h.gameId).map((c) => c.seat)).toEqual([1, 4, 8, 1]);
        await vi.advanceTimersByTimeAsync(ms);
        afterCrash = true;
        vi.stubEnv('LLM_TIMEOUT_MS', '30000');
        await h.play();
      }
      const expired = ms !== null && ms >= 4_000;
      await h.verify({
        actor: 1,
        callIndex: 3,
        expectedSeats: ms !== null && ms >= 10_000 ? [1, 4, 8, 1] : [1, 4, 8, 1, 4, 8],
        expectedTexts: !expired && act === 'chat' ? ['先刀五', '补一句刀七'] : ['先刀五'],
        adoptedAction: act === 'ready' ? 'WOLF_READY' : 'WOLF_CHAT',
        expired,
        viewerIsWolf: false,
      });
    } finally {
      await h.app.close();
    }
  });

  it.each([
    { label: '未断', mode: 'continuous' as const, ms: null, chatMs: 10_000 },
    { label: '3999ms', mode: 'resume' as const, ms: 3_999, chatMs: 10_000 },
    { label: '4000ms', mode: 'resume' as const, ms: 4_000, chatMs: 10_000 },
    { label: '4001ms', mode: 'resume' as const, ms: 4_001, chatMs: 10_000 },
    { label: '阶段到期', mode: 'resume' as const, ms: 10_000, chatMs: 10_000 },
    { label: '真实新消息', mode: 'new-message' as const, ms: 500, chatMs: 40_000 },
  ])('种子 3 玩家 1（狼）· 4 号最终准备写入前中断（$label）', async ({ mode, ms, chatMs }) => {
    let afterCrash = false;
    const h = await wolfChatHarness({
      playerSeat: 1,
      wolfChatMs: chatMs,
      answer: ({ ctx, instruction }) => {
        const seat = ctx.self.seat;
        const list = ctx.privateEvents
          .filter((e) => e.type === 'WOLF_CHAT_POSTED')
          .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
        if (instruction === undefined) {
          if (mode === 'new-message') {
            if (list.includes('改刀九')) {
              return { action: 'chat', speech: `${seat}号同意九`, reason: `${seat}号听从改口` };
            }
            if (list.includes('先看五号')) {
              return seat === 4
                ? { action: 'chat', speech: '四号跟聊', reason: '四号跟聊' }
                : { action: 'ready', reason: '八号暂同' };
            }
            return seat === 4
              ? { action: 'chat', speech: '先刀五', reason: '四号开场' }
              : { action: 'chat', speech: '八号开场', reason: '八号开场' };
          }
          return seat === 4
            ? { action: 'chat', speech: '先刀五', reason: '四号开场' }
            : { action: 'ready', reason: '八号暂不发言' };
        }
        if (seat === 4 && afterCrash && mode !== 'new-message') {
          return { action: 'chat', speech: '改刀九', reason: '不应触发的新刀口' };
        }
        return { action: 'ready', reason: `${seat}号最终准备` };
      },
      shouldCrash: (a) => mode !== 'continuous' && a.type === 'WOLF_READY' && a.seat === 4,
    });
    try {
      const turn = await h.app.inject({
        method: 'POST',
        url: `${h.url}/turn`,
        headers: h.headers,
        payload: { status: 'ready' },
      });
      expect(turn.statusCode).toBe(200);
      await h.play();
      if (mode === 'new-message') {
        await h.postAction({ type: 'WOLF_CHAT', seat: 1, text: '先看五号', ts: Date.now() });
        await vi.advanceTimersByTimeAsync(15_000);
        expect(h.crashed()).toBe(true);
        await vi.advanceTimersByTimeAsync(ms ?? 0);
        await h.postAction({ type: 'WOLF_CHAT', seat: 1, text: '改刀九', ts: Date.now() });
        afterCrash = true;
        await h.play();
        await h.postAction({ type: 'WOLF_READY', seat: 1, ts: Date.now() });
        await vi.advanceTimersByTimeAsync(0);
        const { record, view, snapshot } = await h.readView();
        const texts = record.events
          .filter((e) => e.type === 'WOLF_CHAT_POSTED')
          .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
        expect(texts).toEqual([
          '先刀五',
          '八号开场',
          '先看五号',
          '四号跟聊',
          '改刀九',
          '4号同意九',
          '8号同意九',
        ]);
        expect(record.events.filter((e) => e.type === 'DEGRADED')).toEqual([]);
        expect(fallbackNotices(view, buildEventTimes(view), null)).toEqual([]);
        expect(snapshot.degraded).toEqual([]);
        return;
      }
      await h.postAction({ type: 'WOLF_READY', seat: 1, ts: Date.now() });
      await vi.advanceTimersByTimeAsync(0);
      if (ms !== null) {
        expect(h.crashed()).toBe(true);
        await vi.advanceTimersByTimeAsync(ms);
        afterCrash = true;
        vi.stubEnv('LLM_TIMEOUT_MS', '30000');
        await h.play();
      }
      const expired = ms !== null && ms >= 4_000;
      await h.verify({
        actor: 4,
        callIndex: 2,
        expectedSeats: ms !== null && ms >= chatMs ? [4, 8, 4] : [4, 8, 4, 8],
        expectedTexts: ['先刀五'],
        adoptedAction: 'WOLF_READY',
        expired,
        viewerIsWolf: true,
      });
    } finally {
      await h.app.close();
    }
  });
});
