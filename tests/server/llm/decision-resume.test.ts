import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import * as diagnostics from '@server/diagnostics';
import { GameLoop } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage, usageDetailsOf, usageOf } from '@server/llm/usage';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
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
