import { expect, it, vi } from 'vitest';
import { InMemoryMetaStore, pendingBatch, writeBatch } from '@server/store/meta-store';

it.each(['before', 'after', 'other', 'unreadable', 'normal'] as const)(
  '写入 %s 时只按已确认的同一份记录推进批次',
  async (point) => {
    const store = new InMemoryMetaStore();
    const key = 'game:g';
    const prior = { gameId: 'g', events: [{ seq: 1 }] };
    const record = { gameId: 'g', events: [...prior.events, { seq: 2 }] };
    await store.set(key, prior);
    const batch = pendingBatch(store, 'g', 1, 'DAY_SHERIFF_SIGNUP', 1);
    const advance = vi.fn(() => true);
    const failure = new Error('写失败');
    if (point !== 'normal') {
      const write = store.set.bind(store);
      vi.spyOn(store, 'set').mockImplementationOnce(async (k, value) => {
        if (point === 'after') await write(k, value);
        if (point === 'other') await write(k, { ...record, gameId: 'someone-else' });
        if (point === 'unreadable')
          vi.spyOn(store, 'get').mockRejectedValueOnce(new Error('读取失败'));
        throw failure;
      });
    }
    const result = writeBatch(store, key, record, record.gameId, advance);
    if (point === 'normal') await result;
    else await expect(result).rejects.toBe(failure);
    if (point === 'normal' || point === 'after') {
      expect(advance).toHaveBeenCalledTimes(1);
      expect(advance).toHaveBeenCalledWith(batch);
    } else expect(advance).not.toHaveBeenCalled();
  },
);
