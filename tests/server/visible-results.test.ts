import { expect, it } from 'vitest';
import { latestKeyResult } from '@client/key-result';
import { resultBatches } from '../fixtures/result-batches';

it.each(['hunter', 'expose'] as const)(
  '%s 的公开结果在真实投影中紧接着入夜，不能只剩章节播报',
  async (which) => {
    const { before, after } = await resultBatches(which);
    const delta = after.view.publicEvents.filter((e) => e.seq > before.version);
    expect(delta.map((e) => e.type)).toContain('PLAYER_DIED');
    expect(delta.at(-1)?.type).toBe('NIGHT_STARTED');
    const result = latestKeyResult(delta, after.view.day);
    expect(result?.body).toContain(which === 'hunter' ? '9 号猎人开枪带走 2 号' : '1 号自曝');
    expect(result?.tone).toBe('danger');
  },
);
