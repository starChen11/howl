import { describe, expect, it } from 'vitest';

import type { ProjectedContext } from '@shared/project';
import { announcementsFrom, voiceStyleFor } from '@client/voice';

const base = {
  self: { seat: 1, role: 'wolf', alive: true, personaId: null },
  phase: 'DAY_SPEECH',
  day: 1,
  aliveSeats: [1, 2, 3],
  deadSeats: [],
  publicEvents: [
    {
      gameId: 'g',
      seq: 4,
      ts: 0,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat: 2, text: '我是 2 号' },
    },
    {
      gameId: 'g',
      seq: 5,
      ts: 0,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat: 1, text: '我是玩家' },
    },
    {
      gameId: 'g',
      seq: 6,
      ts: 0,
      type: 'LAST_WORDS',
      visibleTo: 'public',
      payload: { seat: 3, text: '我的遗言' },
    },
  ],
  privateEvents: [
    {
      gameId: 'g',
      seq: 3,
      ts: 0,
      type: 'WOLF_CHAT_POSTED',
      visibleTo: 'wolves',
      payload: { seat: 2, text: '今晚刀 5 号', round: 'night-chat' },
    },
  ],
  knowledge: {
    teammates: [],
    checks: [],
    potions: { heal: 'used', poison: 'used' },
    canShoot: false,
    knownKillTarget: null,
  },
  legalTargets: [],
  pending: null,
} as unknown as ProjectedContext;

describe('语音播报', () => {
  it.each(['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS'] as const)(
    '%s 只把真实原话加入播报队列，同文代发和存疑记录不创建等待',
    (type) => {
      const publicEvents = (['system', 'speaker', 'uncertain'] as const).map((speechSource, i) => ({
        gameId: 'g',
        seq: i + 11,
        ts: 0,
        type,
        visibleTo: 'public' as const,
        payload: { seat: 2, text: '我先过。', speechSource },
      }));
      const queue = announcementsFrom({ ...base, publicEvents, privateEvents: [] }, 1);
      expect(queue.map(({ seq }) => seq)).toEqual([12]);
    },
  );

  it('只播公开的 AI/死者发言，不重复播玩家自己的输入', () => {
    expect(announcementsFrom(base, 1)).toEqual([
      { seq: 3, seat: 2, text: '今晚刀 5 号', kind: 'wolf-chat' },
      { seq: 4, seat: 2, text: '我是 2 号', kind: 'speech' },
      { seq: 6, seat: 3, text: '我的遗言', kind: 'last-words' },
    ]);
  });

  it.each([
    ['villager', true],
    ['wolf', false],
  ] as const)('%s 存活 %s 不把狼聊混进公开播报', (role, alive) => {
    expect(announcementsFrom({ ...base, self: { ...base.self, role, alive } }, 1)).toEqual([
      { seq: 4, seat: 2, text: '我是 2 号', kind: 'speech' },
      { seq: 6, seat: 3, text: '我的遗言', kind: 'last-words' },
    ]);
  });

  it('每个座位有稳定且不同的音色参数', () => {
    expect(voiceStyleFor(2)).toEqual(voiceStyleFor(2));
    expect(voiceStyleFor(2)).not.toEqual(voiceStyleFor(3));
  });
});
