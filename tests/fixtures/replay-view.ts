import type { ReplaySnapshot } from '@shared/replay';

export const snapshot: ReplaySnapshot = {
  gameId: 'g',
  seed: 1,
  finishedAt: 0,
  result: 'wolf',
  winCondition: '神职全部出局',
  timeline: [
    { seq: 1, day: 0, phase: 'LOBBY', text: '身份分配完成' },
    { seq: 2, day: 1, phase: 'NIGHT_WOLF_CHAT', text: '3 号夜聊' },
    {
      seq: 3,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '3 号发言：我是预言家',
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 3, text: '我是预言家' },
    },
    {
      seq: 4,
      day: 1,
      phase: 'DAY_VOTE',
      evidence: {
        kind: 'ballot',
        sheriffSeat: 1,
        votes: [
          { seat: 1, target: 3, halfVotes: 3 },
          { seat: 2, target: 3, halfVotes: 2 },
        ],
      },
      text: '1 号投 3 号（1.5 票），2 号投 3 号（1 票）｜折算票（警长 1 号）：3 号 2.5 票（原始 2 票）',
    },
  ],
  seats: [
    {
      seat: 1,
      role: 'wolf',
      roleLabel: '狼人',
      personaId: 'blunt',
      personaLabel: '直来直去',
      alive: true,
    },
    {
      seat: 3,
      role: 'seer',
      roleLabel: '预言家',
      personaId: null,
      personaLabel: null,
      alive: false,
    },
  ],
  thoughts: [
    {
      seq: 2,
      seat: 1,
      kind: 'speech',
      reason: '我要悍跳预言家',
      chose: '',
      // 模拟意外注入的隐藏思维链字段：AI-5 严禁在主气泡展示它
      ...({ reasoning_content: 'HIDDEN_CHAIN_OF_THOUGHT_MUST_NOT_SHOW' } as Record<
        string,
        unknown
      >),
    },
    { seq: 3, seat: 3, kind: 'speech', reason: '3 号发言太急，像好人', chose: '' },
  ],
  degraded: [3],
};
