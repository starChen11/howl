import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { runGame } from '@server/orchestrator';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { modelAgent, table } from '../orchestrator-decision-table';
import { DecisionDelivery } from '@server/ai/decision-delivery';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('狼聊最终表态落盘后、下一步之前中断', () => {
  beforeEach(() => {
    vi.stubEnv(API_KEY_ENV, 'local-test');
    vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetUsage();
    vi.restoreAllMocks();
  });
  it.each(['发言刚落盘', '准备刚落盘', '补准备之前', '故障后准备之前', '故障后准备之后'] as const)(
    '%s，已生效的最后决定仍只算一次',
    async (point) => {
      const { deps } = await table('NIGHT_WOLF_CHAT', 2);
      const original = deps.registry.submit.bind(deps.registry);
      const stop = new Error('收尾写入中断');
      let finals = 0;
      const fault = point.startsWith('故障后');
      const spy = vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
        const action = args[2];
        if (
          'seat' in action &&
          action.seat === 1 &&
          finals > 0 &&
          (point === '发言刚落盘' ? action.type === 'WOLF_CHAT' : action.type === 'WOLF_READY')
        ) {
          spy.mockRestore();
          if (!point.endsWith('之前')) await original(...args);
          throw stop;
        }
        return original(...args);
      });
      const run = () =>
        runGame({
          ...deps,
          wolfChatMs: 10000,
          wolfAiReady: 'model',
          decide: modelAgent(deps.gameId, ({ ctx, instruction }) => {
            if (!instruction) return { action: 'chat', speech: '先刀五', reason: '开场' };
            if (ctx.self.seat === 1) {
              finals++;
              if (fault) return { action: 'kill', target: 3, reason: '无效' };
              if (point !== '准备刚落盘')
                return {
                  action: 'chat',
                  speech: finals === 1 ? '改刀七' : '改刀九',
                  reason: '收尾',
                };
            }
            return { action: 'ready', reason: '认可' };
          }),
        });
      await expect(run()).rejects.toBe(stop);
      const { record } = await run();
      const rows = decisionOutcomeReport(deps.gameId, record).filter((r) => r.seat === 1);
      expect.soft(finals).toBe(fault ? 2 : 1);
      expect.soft(rows.map((r) => r.status)).toEqual(['adopted', fault ? 'degraded' : 'adopted']);
      expect
        .soft(rows[1]?.actionType)
        .toBe(fault || point === '准备刚落盘' ? 'WOLF_READY' : 'WOLF_CHAT');
      if (fault)
        expect
          .soft(rows[1]?.eventSeq)
          .toBe(record.events.find((e) => e.type === 'WOLF_READY_MARKED')?.seq);
      expect.soft(record.events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
      expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    },
  );
});

describe('C-461 · 决定只在本局内存中保留到交付或过期', () => {
  const window = () => ({ seq: 11, startedAt: Date.now(), deadlineAt: Date.now() + 5000 });
  const choice = {
    action: { type: 'WOLF_VOTE', seat: 2, target: 5, ts: 1 },
    thought: { reason: '只在本局可见' },
  } as const;

  it('并发只选一次，原配置到期主动丢弃结果，时钟回调也不重开', async () => {
    const delivery = new DecisionDelivery(2, window());
    const requests = vi.fn();
    const read = () =>
      delivery.resolve(async (original, selections) => {
        requests();
        selections.begin(2, original, 100, false);
        return choice;
      });
    expect(await Promise.all([read(), read()])).toEqual([choice, choice]);
    await vi.advanceTimersByTimeAsync(99);
    expect(await read()).toEqual(choice);
    await vi.advanceTimersByTimeAsync(1);
    vi.setSystemTime(Date.now() - 50);
    expect(await read()).toEqual({ action: undefined, timedOut: true });
    expect(requests).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['invalid-format', 'empty-content', 'model-error', 'unknown', undefined] as const)(
    '失败原因 %s 已确定，代发前重进不改报超时，也不保存模型内容',
    async (reason) => {
      const delivery = new DecisionDelivery(2, window());
      const failure = {
        action: undefined,
        degraded: true,
        ...(reason === undefined ? { mappingRejected: true } : { failureReason: reason }),
      };
      const request = vi.fn(async () => ({ ...failure, thought: choice.thought }));
      await delivery.resolve(request);
      await vi.advanceTimersByTimeAsync(5001);
      expect(await delivery.resolve(request)).toEqual(failure);
      expect(await delivery.resolve(request)).toEqual(failure);
      expect(request).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('拒绝后改选保留原始请求的序号，不能把另一席或另一版本的结果串进来', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const batch = registry.pendingBatch('game', 11, 'DAY_SHERIFF_SPEECH', 1);
    const delivery = batch.forSeat(2, window());
    await delivery.resolve(async () => choice);
    delivery.reject('不能执行');
    await delivery.resolve(async () => choice);
    await vi.advanceTimersByTimeAsync(5000);
    expect(registry.decisionProgress('game', 11, 'DAY_SHERIFF_SPEECH', 1, 2)).toMatchObject({
      seq: 11,
      engineRejected: true,
      reselected: true,
    });
    expect(registry.decisionProgress('other', 11, 'DAY_SHERIFF_SPEECH', 1, 2)).toBeUndefined();
    expect(registry.decisionProgress('game', 11, 'DAY_SHERIFF_SPEECH', 1, 4)).toBeUndefined();
    expect(registry.decisionProgress('game', 12, 'DAY_SHERIFF_SPEECH', 1, 2)).toBeUndefined();
    expect(registry.decisionProgress('game', 11, 'DAY_SHERIFF_SPEECH', 2, 2)).toBeUndefined();
    expect(registry.decisionProgress('game', 11, 'DAY_SPEECH', 1, 2)).toBeUndefined();
  });

  it.each(['换版', '换阶段', '换日', '释放'] as const)(
    '%s立即清理，同存储另一局不受影响',
    async (edge) => {
      const store = new InMemoryMetaStore();
      const loop = new GameRegistry(store);
      const routes = new GameRegistry(store);
      const session = await loop.createSession();
      const { gameId } = await loop.createGame(session, { mode: 'slaughter-side' });
      const phase = 'NIGHT_WOLVES';
      const batch = loop.pendingBatch(gameId, 11, phase, 1);
      const first = batch.forSeat(2, window());
      const other = loop.pendingBatch('other', 11, phase, 1).forSeat(2, window());
      await first.resolve(async () => choice);
      await other.resolve(async () => choice);
      expect(routes.pendingBatch(gameId, 11, phase, 1)).toBe(batch);
      expect(await store.keys('')).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(2);
      if (edge === '释放') await routes.release(gameId);
      else
        routes.pendingBatch(
          gameId,
          edge === '换版' ? 12 : 11,
          edge === '换阶段' ? 'NIGHT_SEER' : phase,
          edge === '换日' ? 2 : 1,
        );
      expect(vi.getTimerCount()).toBe(1);
      const unexpected = vi.fn(async () => choice);
      expect(await first.resolve(unexpected)).toEqual({ action: undefined, timedOut: true });
      expect(await other.resolve(unexpected)).toEqual(choice);
      expect(unexpected).not.toHaveBeenCalled();
      other.close();
    },
  );

  it('对局释放时中止在途决定，迟到的私有结果不会重新挂回', async () => {
    const delivery = new DecisionDelivery(2, window());
    const aborted = vi.fn();
    const pending = delivery.resolve(async (original, selections) => {
      const turn = selections.begin(2, original, 100, false);
      turn?.controller.signal.addEventListener('abort', aborted);
      return choice;
    });
    delivery.close();
    expect(await pending).toEqual({ action: undefined, timedOut: true });
    expect(aborted).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
