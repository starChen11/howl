import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DecisionDelivery } from '@server/ai/decision-delivery';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
