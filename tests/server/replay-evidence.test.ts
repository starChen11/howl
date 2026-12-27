import { describe, expect, it } from 'vitest';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import type { EventEnvelope } from '@shared/events';
import type { GameState } from '@shared/domain';

type Row = [EventEnvelope['type'], Record<string, unknown>];
function snapshot(rows: Row[], playerSeat = 1) {
  const events = rows.map(([type, payload], i): EventEnvelope => ({
    type,
    payload,
    gameId: 'g',
    ts: i,
    seq: i + 1,
    visibleTo: 'public',
  }));
  return buildReplaySnapshot({ seats: [], sheriffSeat: 7 } as unknown as GameState, events, {
    gameId: 'g',
    seed: 2,
    playerSeat,
    finishedAt: 200,
  });
}
const change = (to: string): Row => ['PHASE_CHANGED', { to }];
const speak = (text = '先听 6 号。'): Row => ['SPEECH', { seat: 5, text }];
const sayWhy = (decisionSeq: number, more: Record<string, unknown> = {}): Row => [
  'AI_THOUGHT',
  {
    seat: 5,
    phase: 'DAY_SPEECH',
    decisionAction: 'SPEECH',
    decisionSeq,
    reason: '保留分歧',
    ...more,
  },
];
const voteWhy = (
  decisionSeq: number,
  seat: number,
  target: number | 'abstain',
  phase = 'DAY_VOTE',
) => sayWhy(decisionSeq, { seat, target, phase, decisionAction: 'VOTE' });
const votes = [
  { seat: 2, target: 3 },
  { seat: 9, target: 3 },
  { seat: 4, target: 9 },
  { seat: 5, target: 'abstain' as const },
];
const countedVotes = votes.map((vote) => ({ ...vote, halfVotes: vote.seat === 4 ? 3 : 2 }));
const ballot = (payload: Record<string, unknown> = {}): Row => [
  'VOTE_REVEALED',
  { votes, countedVotes, sheriffSeat: 4, ...payload },
];
const died: Row = ['PLAYER_DIED', { seat: 3, cause: 'lynch' }];
const ended: Row = ['GAME_ENDED', { result: 'good', condition: 'all-wolves-dead' }];

describe('RFC-037 · 依据实际动作和审计边界配对', () => {
  it('连续发言、竞选、归票、PK 和遗言，按各自决定之前的阶段匹配', () => {
    const rows: Row[] = [];
    for (const [phase, type] of [
      ['DAY_SHERIFF_SPEECH', 'SHERIFF_SPEECH'],
      ['DAY_SHERIFF_PK', 'SHERIFF_SPEECH'],
      ['DAY_SPEECH', 'SPEECH'],
      ['DAY_SHERIFF_FINAL_SPEECH', 'SPEECH'],
      ['DAY_PK_SPEECH', 'SPEECH'],
      ['DAY_LAST_WORDS', 'LAST_WORDS'],
    ] as const) {
      rows.push(change(phase), [type, { seat: 5, text: ' 原话 ' + phase + ' ' }]);
      if (phase === 'DAY_PK_SPEECH') rows.push(change('DAY_VOTE_RUNOFF'));
      if (phase === 'DAY_LAST_WORDS') rows.push(['NIGHT_STARTED', {}], change('NIGHT_WOLF_CHAT'));
      rows.push(sayWhy(rows.length, { phase }));
    }
    const s = snapshot(rows);
    const speeches = s.timeline.flatMap((x) => (x.evidence?.kind === 'speech' ? [x.evidence] : []));
    expect(speeches).toHaveLength(6);
    expect(speeches).toEqual(
      s.thoughts.map((t) => ({
        kind: 'speech',
        seat: 5,
        text: ' 原话 ' + String(rows[t.seq - 1]?.[1]?.['phase']) + ' ',
        thoughtSeq: t.seq,
      })),
    );
  });

  it.each<[string, Row[]]>([
    ['错席', [sayWhy(2, { seat: 6 })]],
    ['错阶段', [sayWhy(2, { phase: 'DAY_LAST_WORDS' })]],
    ['缺阶段', [sayWhy(2, { phase: undefined })]],
    ['缺动作', [sayWhy(2, { decisionAction: undefined })]],
    ['跨动作', [sayWhy(2, { decisionAction: 'VOTE' })]],
    ['缺边界', [sayWhy(2, { decisionSeq: undefined })]],
    ['未计入转场', [change('DAY_VOTE'), sayWhy(2)]],
    ['穿过下一人的选择', [['SPEECH_SKIPPED', { seat: 4 }], sayWhy(3)]],
    ['计入下一天', [['DAY_STARTED', { day: 2, diedLastNight: [] }], sayWhy(3)]],
    ['跨轮', [change('DAY_VOTE'), change('DAY_PK_SPEECH'), sayWhy(4)]],
    ['存在降级', [['DEGRADED', { seat: 6, phase: 'DAY_SPEECH' }], sayWhy(2)]],
    ['同一决定重复审计', [sayWhy(2), sayWhy(2)]],
    ['没有结构化理由', [sayWhy(2, { reason: ' ', detail: '自由文本' })]],
  ])('拒绝不确定的原话动机 · %s', (name, tail) => {
    const s = snapshot([change('DAY_SPEECH'), speak(), ...tail]);
    expect(s.timeline[1]?.evidence, name).toEqual({ kind: 'speech', seat: 5, text: '先听 6 号。' });
    expect(s.thoughts).toHaveLength(tail.filter(([type]) => type === 'AI_THOUGHT').length);
  });

  it('真人、系统公告、跳过与空格不补动机，狼票、警长票不算放逐', () => {
    const s = snapshot(
      [
        change('DAY_SPEECH'),
        speak(),
        sayWhy(2),
        speak('  '),
        ['SPEECH_SKIPPED', { seat: 1 }],
        ['WOLF_VOTE_REVEALED', { votes }],
        ['SHERIFF_VOTE_REVEALED', { votes, tied: [] }],
        ended,
      ],
      5,
    );
    expect(s.timeline.flatMap((e) => e.evidence ?? [])).toEqual([
      { kind: 'speech', seat: 5, text: '先听 6 号。' },
      { kind: 'end' },
    ]);
  });
});

it('同轮其他人的降级和拒绝都不重置票箱，换日、自曝和重投会隔断', () => {
  const cast: Row = ['VOTE_CAST', { seat: 2, target: 3 }];
  const audit: Row = ['DEGRADED', { seat: 9, phase: 'DAY_VOTE', reason: 'timeout' }];
  const rejected: Row = [
    'REJECTED',
    { actionType: 'VOTE', code: 'ALREADY_VOTED', message: '已投票' },
  ];
  const read = (...middle: Row[]) =>
    snapshot([change('DAY_VOTE'), cast, voteWhy(2, 2, 3), ...middle, ballot()]).timeline.at(-1)
      ?.evidence;
  const present = {
    votes: [
      expect.objectContaining({ seat: 2, thoughtSeq: 3 }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    ],
  };
  expect(read(audit)).toMatchObject(present);
  expect(read(rejected)).toMatchObject(present);
  for (const interruption of [
    change('DAY_VOTE_RUNOFF'),
    ['NIGHT_STARTED', {}] as Row,
    ['SELF_EXPOSE', { seat: 8 }] as Row,
  ]) {
    expect(read(rejected, interruption)).not.toMatchObject(present);
  }
});
it('警徽移交后，前后两次唱票各用当时的警长折算', () => {
  const other = countedVotes.map((v) => ({ ...v, halfVotes: v.seat === 2 ? 3 : 2 }));
  const s = snapshot([
    change('DAY_VOTE'),
    ballot(),
    change('DAY_BADGE_TRANSFER'),
    ['BADGE_TRANSFERRED', { from: 4, to: 2 }],
    ['NIGHT_STARTED', { day: 2 }],
    ['DAY_STARTED', { day: 2, diedLastNight: [] }],
    change('DAY_VOTE'),
    ballot({ sheriffSeat: 2, countedVotes: other }),
  ]);
  const ballots = s.timeline.flatMap((e) => (e.evidence?.kind === 'ballot' ? [e.evidence] : []));
  expect(ballots.map((b) => [b.sheriffSeat, b.votes.map((v) => v.halfVotes)])).toEqual([
    [4, [2, 2, 3, 2]],
    [2, [3, 2, 2, 2]],
  ]);
});
it('遗言后仅一次转场，翻牌前也只能回查这一段遗言的理由', () => {
  const s = snapshot([
    change('DAY_LAST_WORDS'),
    ['LAST_WORDS', { seat: 5, text: '请再听一次。' }],
    change('DAY_SPEECH'),
    sayWhy(3, { phase: 'DAY_LAST_WORDS' }),
  ]);
  expect(s.timeline[1]?.evidence).toMatchObject({ kind: 'speech', seat: 5, thoughtSeq: 4 });
});
it('旧记录从遗言公告才开始，有明确日期时不猜第一夜', () => {
  const s = snapshot([
    ['LAST_WORDS_STARTED', { day: 3, seats: [5], mode: 'exile' }],
    change('DAY_LAST_WORDS'),
    ['LAST_WORDS', { seat: 5, text: '三天了。' }],
    ['NIGHT_STARTED', {}],
    change('NIGHT_WOLF_CHAT'),
  ]);
  expect(s.timeline.map((e) => e.day)).toEqual([3, 3, 3, 4]);
  expect(s.timeline[0]?.phase).toBe('DAY_LAST_WORDS');
});
it('入夜公告的可选日次往返，空公告不补写日期', async () => {
  const { PAYLOAD_SCHEMAS } = await import('@shared/schemas');
  expect(PAYLOAD_SCHEMAS.NIGHT_STARTED.parse({ day: 3 })).toEqual({ day: 3 });
  expect(PAYLOAD_SCHEMAS.NIGHT_STARTED.parse({})).toEqual({});
  expect(PAYLOAD_SCHEMAS.NIGHT_STARTED.safeParse({ day: -1 }).success).toBe(false);
});
it('公开记录区分模型无法发言和无法投票，未记录阶段时不猜', () => {
  const s = snapshot([
    ['DEGRADED', { seat: 3, phase: 'DAY_VOTE' }],
    ['DEGRADED', { seat: 4 }],
    ['DEGRADED', { seat: 2, phase: 'DAY_SPEECH', fallbackText: '我先听' }],
  ]);
  expect(s.timeline[0]?.text).toContain('3 号投票降级');
  expect(s.timeline[0]?.text).toContain('原因未知');
  expect(s.timeline[1]?.text).not.toContain('发言降级');
  expect(s.timeline[1]?.text).not.toMatch(/补票|投票/);
  expect(s.timeline[1]?.text).toContain('动作未知');
  expect(s.timeline[1]?.text).toContain('原因未知');
  expect(s.timeline[2]?.text).toContain('2 号发言降级');
  expect(s.timeline[2]?.text).toContain('来源存疑');
});

it('系统代发与来源存疑的发言不生成本人原话证据，也不关联个人动机', () => {
  const s = snapshot([
    change('DAY_SPEECH'),
    ['SPEECH', { seat: 5, text: '我先过。', speechSource: 'system' }],
    sayWhy(2),
    ['SPEECH', { seat: 6, text: '我先过。', speechSource: 'uncertain' }],
    sayWhy(4, { seat: 6 }),
    ['SPEECH', { seat: 7, text: '我先过。', speechSource: 'speaker' }],
    sayWhy(6, { seat: 7 }),
    ['SPEECH', { seat: 8, text: '我先过。' }],
    ['DEGRADED', { seat: 8, phase: 'DAY_SPEECH' }],
    sayWhy(8, { seat: 8 }),
  ]);
  expect(s.timeline.find((e) => e.seq === 2)?.evidence).toBeUndefined();
  expect(s.timeline.find((e) => e.seq === 4)?.evidence).toBeUndefined();
  expect(s.timeline.find((e) => e.seq === 6)?.evidence).toEqual({
    kind: 'speech',
    seat: 7,
    text: '我先过。',
    thoughtSeq: 7,
  });
  expect(s.timeline.find((e) => e.seq === 8)?.speechSource).toBe('uncertain');
  expect(s.timeline.find((e) => e.seq === 8)?.evidence).toBeUndefined();
});

it('CR-032 · 离线同文保留作者，转场后补记故障只指回当次代发', () => {
  const s = snapshot([
    change('DAY_SPEECH'),
    ['SPEECH', { seat: 5, text: '我先过。', speechSource: 'speaker' }],
    change('DAY_VOTE'),
    change('DAY_PK_SPEECH'),
    ['SPEECH', { seat: 5, text: '我先过。', speechSource: 'system' }],
    change('DAY_VOTE_RUNOFF'),
    [
      'DEGRADED',
      {
        seat: 5,
        phase: 'DAY_PK_SPEECH',
        speechSeq: 5,
        fallbackText: '我先过。',
        reason: 'timeout',
      },
    ],
  ]);
  const row = (seq: number) => s.timeline.find((e) => e.seq === seq);
  expect(row(2)?.evidence).toEqual({ kind: 'speech', seat: 5, text: '我先过。' });
  expect(row(5)?.evidence).toBeUndefined();
  expect(row(5)?.speechSource).toBe('system');
  expect(row(5)?.degradedSeq).toBe(7);
  expect(row(7)?.degradation?.speechSeq).toBe(5);
});

it('同轮同席投票降级不关联个人动机，且保留原票权与其他席位的动机', () => {
  const s = snapshot([
    change('DAY_VOTE'),
    ['VOTE_CAST', { seat: 2, target: 3 }],
    voteWhy(2, 2, 3),
    ['VOTE_CAST', { seat: 4, target: 9 }],
    voteWhy(4, 4, 9),
    ['DEGRADED', { seat: 4, phase: 'DAY_VOTE', reason: 'timeout' }],
    ballot(),
  ]);
  expect(s.timeline.at(-1)?.evidence).toEqual({
    kind: 'ballot',
    sheriffSeat: 4,
    votes: [
      { seat: 2, target: 3, halfVotes: 2, thoughtSeq: 3 },
      { seat: 9, target: 3, halfVotes: 2 },
      { seat: 4, target: 9, halfVotes: 3 },
      { seat: 5, target: 'abstain', halfVotes: 2 },
    ],
  });
});

describe('RFC-037 · 原始唱票保留顺序，折算和动机分别核实', () => {
  it('最后一票连带唱票、转场和放逐，仍归还给投票的那个人', () => {
    const rows: Row[] = [change('DAY_VOTE')];
    for (const v of votes) {
      rows.push(['VOTE_CAST', v]);
      if (v.target === 'abstain')
        rows.push(
          ballot({ countedVotes: [...countedVotes].reverse() }),
          change('DAY_LYNCH'),
          died,
          ended,
        );
      rows.push(voteWhy(rows.length, v.seat, v.target));
    }
    const s = snapshot(rows);
    expect(s.timeline.find((e) => e.seq === 9)?.evidence).toEqual({
      kind: 'ballot',
      sheriffSeat: 4,
      votes: countedVotes.map((v, i) => ({ ...v, thoughtSeq: [3, 5, 7, 13][i] })),
    });
    expect(s.timeline.find((e) => e.seq === 11)?.evidence).toEqual({
      kind: 'exile',
      seat: 3,
      ballotSeq: 9,
    });
    expect(ReplaySnapshotSchema.parse(s)).toEqual(s);
  });
  it('首轮平票再发言，重投不能借用首轮动机，审计间隔不打断放逐对应关系', () => {
    const s = snapshot([
      change('DAY_VOTE'),
      ['VOTE_CAST', { seat: 2, target: 3 }],
      voteWhy(2, 2, 3),
      ballot({
        votes: [
          { seat: 2, target: 3 },
          { seat: 9, target: 2 },
        ],
        countedVotes: undefined,
      }),
      change('DAY_PK_SPEECH'),
      speak(),
      change('DAY_VOTE_RUNOFF'),
      ['VOTE_CAST', { seat: 2, target: 3 }],
      voteWhy(8, 2, 9, 'DAY_VOTE_RUNOFF'),
      ['VOTE_CAST', { seat: 9, target: 3 }],
      ballot(),
      change('DAY_LYNCH'),
      voteWhy(12, 9, 3, 'DAY_VOTE_RUNOFF'),
      died,
    ]);
    expect(s.timeline.find((e) => e.seq === 4)?.evidence).toEqual({
      kind: 'ballot',
      opensPk: true,
      votes: [
        { seat: 2, target: 3, thoughtSeq: 3 },
        { seat: 9, target: 2 },
      ],
    });
    expect(s.timeline.find((e) => e.seq === 11)?.evidence).toEqual({
      kind: 'ballot',
      votes: countedVotes.map((v) => (v.seat === 9 ? { ...v, thoughtSeq: 13 } : v)),
      sheriffSeat: 4,
    });
    expect(s.timeline.at(-1)?.evidence).toEqual({ kind: 'exile', seat: 3, ballotSeq: 11 });
  });
  it.each([
    ['无警徽记录', { sheriffSeat: undefined }],
    ['警长不符', { sheriffSeat: 9 }],
    ['无折算', { countedVotes: undefined }],
    ['少一张', { countedVotes: countedVotes.slice(1) }],
    ['重复计票', { countedVotes: [...countedVotes.slice(1), countedVotes[1]] }],
    ['投票目标冲突', { countedVotes: countedVotes.map((v) => ({ ...v, target: 2 })) }],
    ['票权矛盾', { countedVotes: countedVotes.map((v) => ({ ...v, halfVotes: 2 })) }],
  ] as const)('整组只显示原票 · %s', (_, payload) => {
    const row = snapshot([ballot(payload)]).timeline[0];
    expect(row?.evidence).toEqual({ kind: 'ballot', votes });
    expect(row?.text).not.toMatch(/折算|警长|1.5/);
  });
  it('重复原票和重复暗投不产生唯一对应，明确无警长可以核算', () => {
    const copy = { seat: 2, target: 3 };
    const s = snapshot([
      change('DAY_VOTE'),
      ['VOTE_CAST', copy],
      voteWhy(2, 2, 3),
      ['VOTE_CAST', copy],
      voteWhy(4, 2, 3),
      ballot({ votes: [copy, copy], countedVotes: [countedVotes[0], countedVotes[0]] }),
    ]);
    expect(s.timeline.at(-1)?.evidence).toEqual({ kind: 'ballot', votes: [copy, copy] });
    expect(
      snapshot([ballot({ sheriffSeat: null, votes: [copy], countedVotes: [countedVotes[0]] })])
        .timeline[0]?.evidence,
    ).toEqual({ kind: 'ballot', sheriffSeat: null, votes: [countedVotes[0]] });
  });
  it.each<[string, Row[]]>([
    ['没有进入放逐', []],
    ['另一次死因', [change('DAY_LYNCH'), ['PLAYER_DIED', { seat: 8, cause: 'shoot' }]]],
    ['换日', [change('DAY_LYNCH'), ['DAY_STARTED', { day: 2, diedLastNight: [] }]]],
    ['跨轮', [change('DAY_LYNCH'), change('DAY_VOTE_RUNOFF')]],
    ['再次唱票', [change('DAY_LYNCH'), ballot()]],
  ])('只有出局事实，无可靠的唱票引用 · %s', (_, tail) => {
    expect(
      snapshot([change('DAY_VOTE'), ballot(), ...tail, died]).timeline.at(-1)?.evidence,
    ).toEqual({ kind: 'exile', seat: 3 });
  });
});
