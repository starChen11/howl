import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SeatId } from '@shared/domain';
import { decisionOutcomeReport, degradationStateFor } from '@server/ai/decision-outcome';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { committedMessages } from '@server/stream/committed';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  resetUsage();
});

it.each(['连续', '动作', '理由'] as const)(
  'C-491 · 3 号上警成功重置前一席失败次数，%s后恢复不误报',
  async (cut) => {
    const { deps } = await table('DAY_SHERIFF_SIGNUP', 1);
    const stop = new Error('已写上警');
    const { registry, gameId } = deps;
    if (cut === '动作') {
      const submit = registry.submit.bind(registry);
      const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
        const result = await submit(...args);
        if (args[2].type === 'SHERIFF_SIGNUP' && args[2].seat === 3) {
          spy.mockRestore();
          throw stop;
        }
        return result;
      });
    }
    if (cut === '理由') {
      const append = registry.appendEvents.bind(registry);
      const spy = vi.spyOn(registry, 'appendEvents').mockImplementation(async (...args) => {
        const result = await append(...args);
        if (args[1].some((e) => e.type === 'AI_THOUGHT' && e.visibleTo === 'self:3')) {
          spy.mockRestore();
          throw stop;
        }
        return result;
      });
    }
    const run = () =>
      runGame({
        ...deps,
        decide: modelAgent(gameId, ({ ctx }) =>
          [2, 4, 5].includes(ctx.self.seat)
            ? { action: 'kill', target: 7, reason: '不符合当前阶段' }
            : { action: 'signup', reason: '上警' },
        ),
      });
    if (cut !== '连续') {
      await expect(run()).rejects.toBe(stop);
      await vi.advanceTimersByTimeAsync(10);
    }
    const { record } = await run();
    const state = registry.stateOf(record);
    const rows = decisionOutcomeReport(gameId, record).filter((r) => r.seat >= 2 && r.seat <= 5);
    expect(rows.map((row) => row.status)).toEqual(['degraded', 'adopted', 'degraded', 'degraded']);
    expect(callsOf(gameId).filter((c) => c.seat <= 5)).toHaveLength(7);
    const notices = committedMessages(record, state).filter((m) => m.type === 'degraded');
    expect(notices.map((m) => m.consecutive)).toEqual([1, 1, 2]);
    expect(degradationStateFor(record, 1, state)).toEqual({
      total: 3,
      consecutive: 0,
      warned: false,
    });
  },
);

it.each(['连续', '准备前', '准备后'] as const)(
  '狼聊收尾被取消，%s只补一次准备，保留取消并且不报故障',
  async (cut) => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 2);
    const stop = new Error('准备中断');
    const { registry } = deps;
    if (cut !== '连续') {
      const submit = registry.submit.bind(registry);
      const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
        if (args[2].type !== 'WOLF_READY' || args[2].seat !== 1) return submit(...args);
        spy.mockRestore();
        if (cut === '准备后') await submit(...args);
        throw stop;
      });
    }
    let asks = 0;
    const run = () =>
      runGame({
        ...deps,
        wolfAiReady: 'model',
        wolfChatMs: 10000,
        decide: async ({ seat, instruction }) => {
          const base = { ts: Date.now(), seat: seat as SeatId };
          if (!instruction) return { action: { ...base, type: 'WOLF_CHAT', text: '先听发言' } };
          if (seat === 1) {
            asks++;
            return { action: undefined, cancelled: true };
          }
          return { action: { ...base, type: 'WOLF_READY' } };
        },
      });
    if (cut !== '连续') await expect(run()).rejects.toBe(stop);
    const { record } = await run();
    const ready = record.events.filter(
      (e) => e.type === 'WOLF_READY_MARKED' && (e.payload as { seat: number }).seat === 1,
    );
    const entries = record.decisionOutcomes?.filter(
      (e) => e.seat === 1 && e.actionType === 'WOLF_READY',
    );
    expect(ready).toHaveLength(1);
    expect.soft(asks).toBe(1);
    expect(entries).toMatchObject([
      { eventSeq: ready[0]?.seq, status: 'cancelled', flags: ['cancelled'] },
    ]);
    expect(record.events.filter((e) => e.type === 'DEGRADED')).toHaveLength(0);
  },
);
