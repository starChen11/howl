import { SEAT_IDS } from '@shared/domain';
import type { ProjectedContext } from '@shared/project';
import type { TextMessage } from '@server/llm/complete-text';
import type { ReplaySnapshot } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

export const fixtures = {
  ping: [
    { role: 'system', content: '这是虚构桌游的连通测试。只返回一个 JSON 对象，不能附加解释。' },
    { role: 'user', content: '如果能读到第 3 号的消息，请返回 {"seat":3}。' },
  ],
} satisfies Record<string, TextMessage[]>;

export function trialContext(speech: boolean): ProjectedContext {
  return {
    self: { seat: 3, role: speech ? 'villager' : 'seer', alive: true, personaId: null },
    phase: speech ? 'DAY_SPEECH' : 'NIGHT',
    day: 1,
    aliveSeats: [...SEAT_IDS],
    deadSeats: [],
    publicEvents: speech
      ? [
          {
            gameId: 'trial',
            seq: 1,
            ts: 0,
            type: 'DAY_STARTED',
            visibleTo: 'public',
            payload: { day: 1, diedLastNight: [], speechStartSeat: 1 },
          },
          {
            gameId: 'trial',
            seq: 2,
            ts: 1,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 1, text: '昨晚没人出局，肯定是女巫救了自己。' },
          },
          {
            gameId: 'trial',
            seq: 3,
            ts: 2,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '1号你确定吗？我想听听后面怎么说。' },
          },
        ]
      : [],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: speech ? [] : [1, 2, 4, 5, 6, 7, 8, 9],
    pending: speech ? 'speak' : 'check',
  };
}
export const trialDirection =
  '请用 action 为 speak 的中文短句回应 1 号的判断，明确指出本局的自救规则。只使用当时能知道的事实。';

const roles = [
  'wolf',
  'seer',
  'villager',
  'wolf',
  'witch',
  'hunter',
  'villager',
  'wolf',
  'villager',
] as const;
/** 仅供单题校验。已结算的虚构摘录，不读取任何真实对局。 */
export const reviewFixture: ReplaySnapshot = {
  gameId: 'trial',
  seed: 19,
  finishedAt: 0,
  result: 'good',
  winCondition: '狼人全部出局',
  seats: roles.map((role, i) => ({
    seat: i + 1,
    role,
    roleLabel: ROLE_LABELS[role],
    personaId: null,
    personaLabel: null,
    alive: role !== 'wolf',
  })),
  timeline: [
    { seq: 1, day: 1, phase: 'DAY_SPEECH', text: '4号说自己不信1号，随后又跟着1号要求放逐2号。' },
    { seq: 2, day: 1, phase: 'DAY_VOTE', text: '3号投给了4号，4号被放逐。' },
    { seq: 3, day: 2, phase: 'DAY_SPEECH', text: '2号报出对1号的查杀，1号随后被放逐。' },
    { seq: 4, day: 3, phase: 'DAY_VOTE', text: '8号被放逐，好人获胜。' },
  ],
  thoughts: [
    {
      seq: 2,
      seat: 3,
      kind: 'vote',
      reason: '4号嘴上说不信1号，投票却跟着走，我想不通。',
      chose: '投给4号',
    },
  ],
  degraded: [],
};
export const reviewQuestion = '你第一天怎么敢把那一票给我的？';
