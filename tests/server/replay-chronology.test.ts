import { describe, it, expect } from 'vitest';

import { buildTimeline } from '@server/replay/snapshot';
import type { EventEnvelope } from '@shared/events';
import { dayLabel } from '@shared/phase-labels';
import type { GameState } from '@shared/domain';

function moments(input: Array<[EventEnvelope['type'], Record<string, unknown>]>) {
  const events = input.map(([type, payload], i): EventEnvelope => ({
    type,
    payload,
    gameId: 'g',
    seq: i + 1,
    ts: i,
    visibleTo: 'public',
  }));
  return buildTimeline({ seats: [] } as unknown as GameState, events).map((e) => [
    e.seq,
    e.day === 0 ? '开局' : dayLabel(e.day, e.phase),
  ]);
}

describe('RFC-037 · 事件的实际日期', () => {
  it('开局后就是初夜，入夜公告和同次转场只算一次，首日竞选不推迟', () => {
    const rows = moments([
      ['GAME_STARTED', {}],
      ['WOLF_CHAT_POSTED', { seat: 1, text: '今晚选谁？' }],
      ['WOLF_READY_MARKED', { seat: 2 }],
      ['PHASE_CHANGED', { to: 'NIGHT_WOLF_CHAT' }],
      ['SHERIFF_ELECTION_STARTED', { day: 1 }],
      ['SHERIFF_SIGNUP', { seat: 4, run: true }],
      ['DAY_STARTED', { day: 1, diedLastNight: [] }],
      ['NIGHT_STARTED', {}],
      ['PHASE_CHANGED', { to: 'NIGHT_WOLF_CHAT' }],
      ['PHASE_CHANGED', { to: 'NIGHT_WITCH' }],
      ['DAY_STARTED', { day: 2, diedLastNight: [] }],
      ['NIGHT_STARTED', { day: 3 }],
      ['PHASE_CHANGED', { to: 'NIGHT_WOLF_CHAT' }],
      ['WOLF_READY_MARKED', { seat: 2 }],
      ['DAY_STARTED', { day: 3, diedLastNight: [] }],
    ]);
    expect(rows).toEqual([
      [1, '开局'],
      [2, '第 1 夜'],
      [3, '第 1 夜'],
      [4, '第 1 夜'],
      [5, '第 1 天'],
      [6, '第 1 天'],
      [7, '第 1 天'],
      [9, '第 2 夜'],
      [10, '第 2 夜'],
      [11, '第 2 天'],
      [13, '第 3 夜'],
      [14, '第 3 夜'],
      [15, '第 3 天'],
    ]);
  });
  it('实际天亮是开枪与连带死亡的分界，名称相同也不能倒退', () => {
    const rows = moments([
      ['NIGHT_STARTED', { day: 2 }],
      ['PHASE_CHANGED', { to: 'NIGHT_HUNTER_SHOOT' }],
      ['HUNTER_SHOOT', { seat: 7, target: 3 }],
      ['PLAYER_DIED', { seat: 3, cause: 'shoot' }],
      ['DAY_STARTED', { day: 2, diedLastNight: [3, 7] }],
      ['PHASE_CHANGED', { to: 'DAY_LAST_WORDS' }],
      ['LAST_WORDS', { seat: 7, text: '注意 3 号' }],
      ['PHASE_CHANGED', { to: 'NIGHT_HUNTER_SHOOT' }],
      ['HUNTER_SHOOT', { seat: 7, target: 3 }],
      ['PLAYER_DIED', { seat: 3, cause: 'shoot' }],
      ['PHASE_CHANGED', { to: 'NIGHT_WOLF_CHAT' }],
    ]);
    expect(rows).toEqual([
      [2, '第 2 夜'],
      [3, '第 2 夜'],
      [4, '第 2 夜'],
      [5, '第 2 天'],
      [6, '第 2 天'],
      [7, '第 2 天'],
      [8, '第 2 天'],
      [9, '第 2 天'],
      [10, '第 2 天'],
      [11, '第 3 夜'],
    ]);
  });
});

it('RFC-037 / CR-032 · 仅有席位的早期降级明示动作未知与原因未知，默认投票不写成替代台词', () => {
  const rows = buildTimeline({ seats: [] } as unknown as GameState, [
    { gameId: 'g', seq: 1, ts: 1, type: 'DEGRADED', visibleTo: 'public', payload: { seat: 3 } },
    {
      gameId: 'g',
      seq: 2,
      ts: 2,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: { seat: 2, phase: 'DAY_VOTE', reason: 'timeout' },
    },
  ]);
  expect(rows[0]?.evidence).toBeUndefined();
  expect(rows[0]?.text).toContain('动作未知');
  expect(rows[0]?.text).toContain('原因未知');
  expect(rows[0]?.text).not.toMatch(/补票|替代发言|短句替代/);

  expect(rows[1]?.evidence).toBeUndefined();
  expect(rows[1]?.phase).toBe('DAY_VOTE');
  expect(rows[1]?.text).toContain('等待超时');
  expect(rows[1]?.text).toContain('默认动作');
  expect(rows[1]?.text).not.toMatch(/替代发言|短句替代/);
});

it('RFC-010 AC-13 · 遗言系统代发后进入次夜，后置降级仍归属原遗言日次与阶段', () => {
  const rows = buildTimeline({ seats: [] } as unknown as GameState, [
    {
      gameId: 'g',
      seq: 1,
      ts: 1,
      type: 'DAY_STARTED',
      visibleTo: 'public',
      payload: { day: 1, diedLastNight: [5], speechStartSeat: 6 },
    },
    {
      gameId: 'g',
      seq: 2,
      ts: 2,
      type: 'PHASE_CHANGED',
      visibleTo: 'public',
      payload: { from: 'DAY_ANNOUNCE', to: 'DAY_LAST_WORDS' },
    },
    {
      gameId: 'g',
      seq: 3,
      ts: 3,
      type: 'LAST_WORDS',
      visibleTo: 'public',
      payload: { seat: 5, text: '我先过。', speechSource: 'system' },
    },
    {
      gameId: 'g',
      seq: 4,
      ts: 4,
      type: 'NIGHT_STARTED',
      visibleTo: 'public',
      payload: {},
    },
    {
      gameId: 'g',
      seq: 5,
      ts: 5,
      type: 'PHASE_CHANGED',
      visibleTo: 'public',
      payload: { from: 'DAY_LAST_WORDS', to: 'NIGHT_WOLF_CHAT' },
    },
    {
      gameId: 'g',
      seq: 6,
      ts: 6,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: {
        seat: 5,
        phase: 'DAY_LAST_WORDS',
        reason: 'timeout',
        fallbackText: '我先过。',
        speechSeq: 3,
      },
    },
  ]);
  const speech = rows.find((entry) => entry.seq === 3);
  const degraded = rows.find((entry) => entry.seq === 6);
  expect([speech?.day, speech?.phase]).toEqual([1, 'DAY_LAST_WORDS']);
  expect([degraded?.day, degraded?.phase]).toEqual([1, 'DAY_LAST_WORDS']);
});
