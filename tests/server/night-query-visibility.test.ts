import { describe, expect, it } from 'vitest';

import type { Phase } from '@shared/domain';
import { nightQueryTable } from '../fixtures/night-query';

describe('C-440 · 视图查询参数不能授予行动资格', () => {
  it.each([false, true])('女巫不能在查验阶段取得刀口（已出局 %s）', async (dead) => {
    const { advance, read } = await nightQueryTable(4, 4);
    if (dead) await advance('NIGHT_WOLF_CHAT');
    const state = await advance('NIGHT_SEER');
    expect(state.night?.killTarget).toBe(dead ? 6 : 4);
    const { view } = await read();
    expect(view.self).toMatchObject({ seat: 4, role: 'witch', alive: !dead });
    expect(view.pending).toBeNull();
    expect(view.knowledge.knownKillTarget).toBeNull();
    const requested = await read('witch');
    expect(requested.view.knowledge.knownKillTarget).toBeNull();
    expect(requested.view).toEqual(view);
    expect(requested.timer).toBeNull();
  });

  it.each([9, 6, 2] as const)('%i 号不能从目标名单发现次夜尚未公布的死亡', async (observer) => {
    const { advance, read } = await nightQueryTable(observer, 6);
    const state = await advance('NIGHT_HUNTER_SHOOT');
    expect(state.seats.filter((seat) => !seat.alive).map((seat) => seat.seat)).toEqual([
      2, 5, 6, 7,
    ]);
    const { view } = await read();
    expect(view.self.alive).toBe(observer === 9);
    expect(view.deadSeats).toEqual([2, 6]);
    expect(view.aliveSeats).toEqual([1, 3, 4, 5, 7, 8, 9]);
    expect(view.legalTargets).toEqual([]);
    expect(view.pending).toBeNull();
    for (const query of ['vote', 'shoot', 'badge-transfer', 'check', 'kill']) {
      const requested = await read(query);
      expect.soft(requested.view, query).toEqual(view);
      expect.soft(requested.timer, query).toBeNull();
    }
  });

  it('有权行动时也只能读本轮动作，未知参数仍返回 400', async () => {
    const { advance, get, read } = await nightQueryTable(1, 5);
    await advance('NIGHT_SEER');
    const { view } = await read();
    expect(view.pending).toBe('check');
    expect(view.legalTargets).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect((await read('witch')).view).toEqual(view);
    const invalid = await get('?pending=not-an-action');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
  });
});

describe('C-441 · 主视图和单独计时都不能向旁观者透露夜间子阶段', () => {
  it.each([
    [6, 5],
    [9, 6],
    [6, 6],
    [2, 6],
  ] as const)('%i 号旁观，首夜刀 %i 号', async (observer, victim) => {
    const { advance, read, get } = await nightQueryTable(observer, victim);
    const phases: Phase[] =
      victim === 5 ? [] : ['NIGHT_WOLF_CHAT', 'NIGHT_WOLVES', 'NIGHT_WOLF_RUNOFF'];
    phases.push('NIGHT_SEER', 'NIGHT_WITCH', 'NIGHT_HUNTER_SHOOT');
    for (const phase of phases) {
      await advance(phase);
      const { view, timer } = await read();
      expect(view.phase).toBe('NIGHT');
      expect(view.pending).toBeNull();
      expect.soft(timer, phase).toBeNull();
      const separate = await get('/timer');
      expect(separate.statusCode).toBe(200);
      expect.soft(separate.json(), phase).toEqual({
        phase: 'NIGHT',
        startedAt: null,
        remainingSeconds: 0,
        totalSeconds: null,
      });
    }
  });
});
