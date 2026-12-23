import { describe, expect, it } from 'vitest';
import { ReplaySnapshotSchema } from '@shared/replay-schema';

import {
  GameEndedPayloadSchema,
  PAYLOAD_SCHEMAS,
  HunterShootPayloadSchema,
  PhaseChangedPayloadSchema,
  PlayerDiedPayloadSchema,
  SeerCheckedPayloadSchema,
  WitchPotionUsedPayloadSchema,
  WolfKillChosenPayloadSchema,
} from '@shared/schemas';

/**
 * B3：RFC-003 接管的事件 payload 必须有 Zod schema（RFC-001 §2.3 的「每个 payload」）。
 *
 * 每个 schema 都给一对正反例——只要正例能过，schema 就可能是个 `z.unknown()`;
 * 只要反例被拒，它才真的在校验。
 */

describe('WOLF_KILL_CHOSEN', () => {
  it('接受 { target }，拒绝越界座位与缺字段', () => {
    expect(WolfKillChosenPayloadSchema.safeParse({ target: 3 }).success).toBe(true);
    expect(WolfKillChosenPayloadSchema.safeParse({ target: 10 }).success).toBe(false);
    expect(WolfKillChosenPayloadSchema.safeParse({}).success).toBe(false);
  });
});

it('RFC-037 · 经实际降级 schema 保留已记录的阶段、原因和替代短句，旧事件不添加虚构字段', () => {
  const payload = { seat: 5, phase: 'DAY_SPEECH', reason: 'timeout', fallbackText: '我先过。' };
  expect(PAYLOAD_SCHEMAS.DEGRADED.parse(payload)).toEqual(payload);
  expect(PAYLOAD_SCHEMAS.DEGRADED.parse({ seat: 5 })).toEqual({ seat: 5 });
});

describe('RFC-007 · 事件来源只认结构化字段', () => {
  it.each(['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS'] as const)('%s 保留来源及旧格式', (type) => {
    const schema = PAYLOAD_SCHEMAS[type];
    const old = { seat: 5, text: '{"speechSource":"system"}' };
    expect(schema.parse(old)).toEqual(old);
    for (const speechSource of ['speaker', 'system', 'uncertain']) {
      expect(schema.parse({ ...old, speechSource })).toEqual({ ...old, speechSource });
    }
    expect(schema.safeParse({ ...old, speechSource: 'human' }).success).toBe(false);
  });

  it('投影可以标注个人判断的原话来源，旧判断仍可读取', () => {
    const payload = { seat: 7, decisionSeq: 35, reason: '当时的想法' };
    const schema = PAYLOAD_SCHEMAS.AI_THOUGHT;
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.parse({ ...payload, speechSource: 'uncertain' })).toEqual({
      ...payload,
      speechSource: 'uncertain',
    });
    expect(schema.safeParse({ ...payload, speechSource: 'human' }).success).toBe(false);
  });

  it('引用只接受从 1 开始的安全整数', () => {
    const schema = PAYLOAD_SCHEMAS.DEGRADED;
    const payload = { seat: 5, speechSeq: 63 };
    expect(schema.parse(payload)).toEqual(payload);
    for (const speechSeq of [0, -2, 1.2, '63', Number.MAX_SAFE_INTEGER + 1]) {
      expect(schema.safeParse({ ...payload, speechSeq }).success).toBe(false);
    }
  });
});

describe('SEER_CHECKED', () => {
  it('接受两种结果，拒绝其它结果值', () => {
    expect(SeerCheckedPayloadSchema.safeParse({ target: 2, result: 'wolf' }).success).toBe(true);
    expect(SeerCheckedPayloadSchema.safeParse({ target: 2, result: 'not-wolf' }).success).toBe(
      true,
    );

    expect(SeerCheckedPayloadSchema.safeParse({ target: 2, result: 'maybe' }).success).toBe(false);
    expect(SeerCheckedPayloadSchema.safeParse({ target: 0, result: 'wolf' }).success).toBe(false);
  });
});

describe('WITCH_POTION_USED', () => {
  it('只接受 heal / poison（none 不会产出这条事件）', () => {
    expect(WitchPotionUsedPayloadSchema.safeParse({ potion: 'heal', target: 4 }).success).toBe(
      true,
    );
    expect(WitchPotionUsedPayloadSchema.safeParse({ potion: 'none', target: 4 }).success).toBe(
      false,
    );
  });
});

describe('PLAYER_DIED', () => {
  it('接受四种死因，拒绝未知死因', () => {
    for (const cause of ['wolf', 'poison', 'lynch', 'shoot'] as const) {
      expect(PlayerDiedPayloadSchema.safeParse({ seat: 1, cause }).success).toBe(true);
    }

    expect(PlayerDiedPayloadSchema.safeParse({ seat: 1, cause: 'banana' }).success).toBe(false);
  });
});

describe('HUNTER_SHOOT', () => {
  it('target 允许 null（放弃开枪），但不允许省略', () => {
    expect(HunterShootPayloadSchema.safeParse({ seat: 6, target: null }).success).toBe(true);
    expect(HunterShootPayloadSchema.safeParse({ seat: 6, target: 2 }).success).toBe(true);
    expect(HunterShootPayloadSchema.safeParse({ seat: 6 }).success).toBe(false);
  });
});

describe('PHASE_CHANGED', () => {
  it('from / to 必须是 27 个阶段之一', () => {
    expect(
      PhaseChangedPayloadSchema.safeParse({ from: 'NIGHT_WITCH', to: 'NIGHT_RESOLVE' }).success,
    ).toBe(true);

    expect(PhaseChangedPayloadSchema.safeParse({ from: 'NIGHT_WITCH', to: 'NOPE' }).success).toBe(
      false,
    );
    expect(PhaseChangedPayloadSchema.safeParse({ from: 'NIGHT_WITCH' }).success).toBe(false);
  });
});

describe('GAME_ENDED', () => {
  it('接受两种胜负，condition 必须非空', () => {
    expect(
      GameEndedPayloadSchema.safeParse({ result: 'wolf', condition: 'all-gods-dead' }).success,
    ).toBe(true);

    expect(GameEndedPayloadSchema.safeParse({ result: 'draw', condition: 'x' }).success).toBe(
      false,
    );
    expect(GameEndedPayloadSchema.safeParse({ result: 'wolf', condition: '' }).success).toBe(false);
  });
});

describe('PAYLOAD_SCHEMAS · 登记表完整性（Round 2 评审）', () => {
  it('键集合与已登记的事件一一对应——删掉一条会红', () => {
    // 只测 schema 本体是不够的：把 PAYLOAD_SCHEMAS 里的一条删掉，别的测试照样全绿。
    expect(Object.keys(PAYLOAD_SCHEMAS).sort()).toEqual([
      'AI_THOUGHT',
      'BADGE_DESTROYED',
      'BADGE_TRANSFERRED',
      'DAY_STARTED',
      'DEGRADED',
      'GAME_ENDED',
      'GAME_STARTED',
      'HUNTER_SHOOT',
      'LAST_WORDS',
      'LAST_WORDS_SKIPPED',
      'LAST_WORDS_STARTED',
      'NIGHT_STARTED',
      'PHASE_CHANGED',
      'PLAYER_DIED',
      'REJECTED',
      'SEER_CHECKED',
      'SELF_EXPOSE',
      'SHERIFF_CANDIDATES',
      'SHERIFF_ELECTED',
      'SHERIFF_ELECTION_FAILED',
      'SHERIFF_ELECTION_STARTED',
      'SHERIFF_ORDER_CHOSEN',
      'SHERIFF_SIGNUP',
      'SHERIFF_SPEECH',
      'SHERIFF_SPEECH_SKIPPED',
      'SHERIFF_VOTE_CAST',
      'SHERIFF_VOTE_REVEALED',
      'SHERIFF_WITHDRAWN',
      'SPEECH',
      'SPEECH_SKIPPED',
      'VOTE_CAST',
      'VOTE_REVEALED',
      'WITCH_POTION_USED',
      'WOLF_CHAT_POSTED',
      'WOLF_KILL_CHOSEN',
      'WOLF_READY_MARKED',
      'WOLF_VOTE_CAST',
      'WOLF_VOTE_CONFIRMED',
      'WOLF_VOTE_REVEALED',
    ]);
  });

  it('每个登记项都是可 safeParse 的 Zod schema', () => {
    for (const [type, schema] of Object.entries(PAYLOAD_SCHEMAS)) {
      expect(typeof schema.safeParse, `${type} 缺少 safeParse`).toBe('function');
    }
  });
});

describe('RFC-037 · 复盘证据的边界', () => {
  const entry = { seq: 1, day: 1, phase: 'DAY_SPEECH', text: '早期记录' };
  const historical = {
    gameId: 'g',
    seed: 1,
    finishedAt: 22,
    result: 'wolf',
    winCondition: '屠边',
    timeline: [entry],
    seats: [],
    thoughts: [],
    degraded: [],
  };
  it('早期记录不强制填写证据、局内模式和玩家席位', () => {
    expect(ReplaySnapshotSchema.parse(historical)).toEqual(historical);
  });
  it.each([
    { kind: 'speech', seat: 0, text: 'x' },
    { kind: 'speech', seat: 5, text: 'x', thoughtSeq: 0 },
    { kind: 'ballot', votes: [{ seat: 9, target: 11 }] },
    { kind: 'ballot', votes: [{ seat: 9, target: 'abstain', halfVotes: 1.5 }] },
    { kind: 'ballot', votes: [{ seat: 9, target: 1 }], sheriffSeat: 12 },
    { kind: 'exile', seat: 2, ballotSeq: -1 },
    { kind: 'exile', seat: 1.5 },
  ])('无效座号、半票或序号不能进入展示 · %j', (evidence) => {
    const parsed = ReplaySnapshotSchema.parse({
      ...historical,
      timeline: [{ ...entry, evidence }],
    });
    expect(parsed.timeline[0]).toMatchObject(entry);
    expect(parsed.timeline[0]?.evidence).toBeUndefined();
  });
  it('白名单只传递指定字段', () => {
    const parsed = ReplaySnapshotSchema.parse({
      ...historical,
      timeline: [{ ...entry, evidence: { kind: 'end', unexpected: '丢弃' } }],
    });
    expect(parsed.timeline[0]?.evidence).toEqual({ kind: 'end' });
  });
});
