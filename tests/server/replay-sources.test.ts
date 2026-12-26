import { describe, expect, it } from 'vitest';

import {
  DEGRADATION_REASONS,
  DEGRADATION_REASON_LABELS,
  degradationActionForPhase,
  degradationReasonLabel,
  normalizeDegradationReason,
} from '@shared/degradation';
import type { GameState, Phase } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import { ReplayDegradationSchema, ReplaySnapshotSchema } from '@shared/replay-schema';
import { buildReplaySnapshot, buildTimeline } from '@server/replay/snapshot';

type Row = [
  EventEnvelope['type'],
  Record<string, unknown>,
  EventEnvelope['visibleTo']?,
  { gameId?: string; seq?: number; ts?: number }?,
];

function makeEvents(rows: Row[]): EventEnvelope[] {
  return rows.map(([type, payload, visibleTo = 'public', meta], index) => ({
    gameId: meta?.gameId ?? 'g',
    seq: meta?.seq ?? index + 1,
    ts: meta?.ts ?? index + 1,
    type,
    visibleTo,
    payload,
  }));
}

function makeSnapshot(rows: Row[], playerSeat = 1) {
  return buildReplaySnapshot({ seats: [] } as unknown as GameState, makeEvents(rows), {
    gameId: 'g',
    seed: 7,
    finishedAt: 100,
    playerSeat,
  });
}

describe('RFC-010 AC-11 / RFC-026 AC-6 · 白名单原因与动作分类', () => {
  it('全部白名单原因有对应白话，未知或技术原文归一化为 unknown / 原因未知', () => {
    for (const reason of DEGRADATION_REASONS) {
      expect(normalizeDegradationReason(reason)).toBe(reason);
      expect(degradationReasonLabel(reason)).toBe(DEGRADATION_REASON_LABELS[reason]);
    }
    for (const raw of [undefined, '', 'TIMEOUT', 'HTTP 502', 'DEEPSEEK_API_KEY=sk-x']) {
      expect(normalizeDegradationReason(raw)).toBe('unknown');
      expect(degradationReasonLabel(raw)).toBe('原因未知');
    }
  });

  it('六类公开发言、投票与其余已知动作分开，未知或非行动阶段为 unknown', () => {
    const speeches = [
      'DAY_SPEECH',
      'DAY_PK_SPEECH',
      'DAY_LAST_WORDS',
      'DAY_SHERIFF_SPEECH',
      'DAY_SHERIFF_PK',
      'DAY_SHERIFF_FINAL_SPEECH',
    ];
    const votes = [
      'DAY_VOTE',
      'DAY_VOTE_RUNOFF',
      'DAY_SHERIFF_VOTE',
      'DAY_SHERIFF_RUNOFF',
      'NIGHT_WOLVES',
      'NIGHT_WOLF_RUNOFF',
    ];
    const actions = [
      'NIGHT_WOLF_CHAT',
      'NIGHT_SEER',
      'NIGHT_WITCH',
      'NIGHT_HUNTER_SHOOT',
      'DAY_HUNTER_SHOOT',
      'DAY_SHERIFF_SIGNUP',
      'DAY_SHERIFF_WITHDRAW',
      'DAY_BADGE_TRANSFER',
      'DAY_SHERIFF_ORDER',
    ];
    for (const phase of speeches) expect(degradationActionForPhase(phase)).toBe('speech');
    for (const phase of votes) expect(degradationActionForPhase(phase)).toBe('vote');
    for (const phase of actions) expect(degradationActionForPhase(phase)).toBe('action');
    for (const phase of [undefined, '', 'LOBBY', 'DAY_ANNOUNCE', 'DAY_LYNCH', 'FINISHED', 'NOPE']) {
      expect(degradationActionForPhase(phase)).toBe('unknown');
    }
  });
});

describe('RFC-010 AC-11 / AC-13 · 六阶段代发保留原序号、原日期与原阶段', () => {
  const cases: readonly [Phase, 'SPEECH' | 'SHERIFF_SPEECH' | 'LAST_WORDS', Phase][] = [
    ['DAY_SPEECH', 'SPEECH', 'DAY_VOTE'],
    ['DAY_SHERIFF_FINAL_SPEECH', 'SPEECH', 'DAY_VOTE'],
    ['DAY_PK_SPEECH', 'SPEECH', 'DAY_VOTE_RUNOFF'],
    ['DAY_SHERIFF_SPEECH', 'SHERIFF_SPEECH', 'DAY_SHERIFF_WITHDRAW'],
    ['DAY_SHERIFF_PK', 'SHERIFF_SPEECH', 'DAY_SHERIFF_RUNOFF'],
    ['DAY_LAST_WORDS', 'LAST_WORDS', 'NIGHT_WOLF_CHAT'],
  ];

  it.each(cases)(
    '%s（%s）转场到 %s 后追加 DEGRADED，原发言与降级序号分开且均归属原日期与阶段',
    (speechPhase, eventType, nextPhase) => {
      const rows: Row[] = [
        ['DAY_STARTED', { day: 2, diedLastNight: [], speechStartSeat: 5 }],
        ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: speechPhase }],
        [eventType, { seat: 5, text: '我先过。', speechSource: 'system' }],
      ];
      if (speechPhase === 'DAY_LAST_WORDS') rows.push(['NIGHT_STARTED', {}]);
      rows.push(['PHASE_CHANGED', { from: speechPhase, to: nextPhase }]);
      const degradedSeq = rows.length + 1;
      rows.push([
        'DEGRADED',
        { seat: 5, phase: speechPhase, reason: 'timeout', fallbackText: '我先过。', speechSeq: 3 },
      ]);

      const snapshot = makeSnapshot(rows);
      const speechEntry = snapshot.timeline.find((entry) => entry.seq === 3);
      const degradedEntry = snapshot.timeline.find((entry) => entry.seq === degradedSeq);

      expect(speechEntry).toMatchObject({
        seq: 3,
        day: 2,
        phase: speechPhase,
        speechSource: 'system',
        degradedSeq,
      });
      expect(speechEntry?.evidence).toBeUndefined();
      expect(speechEntry?.text).toContain('系统代发');
      expect(speechEntry?.text).toContain('我先过。');

      expect(degradedEntry).toMatchObject({
        seq: degradedSeq,
        day: 2,
        phase: speechPhase,
        degradation: {
          seat: 5,
          action: 'speech',
          source: 'system',
          speechSeq: 3,
          phase: speechPhase,
          reason: 'timeout',
          reasonLabel: '等待超时',
          fallbackText: '我先过。',
        },
      });
      expect(degradedEntry?.evidence).toBeUndefined();
      expect(degradedEntry?.text).toContain('等待超时');
      expect(degradedEntry?.text).toContain('系统代发');
      expect(degradedEntry?.text).toContain('替代发言：我先过。');
      expect(degradedEntry?.degradation?.detail).toContain('等待超时');
      expect(snapshot.degraded).toEqual([degradedSeq]);
      expect(ReplaySnapshotSchema.parse(snapshot)).toEqual(snapshot);
    },
  );
});

describe('RFC-010 AC-13 · 原话、脚本、主动过麦、系统代发与存疑严格分开', () => {
  it('同席同文跨轮次分别保留，伪造系统标记不改原话，代发与存疑无本人证据或动机', () => {
    const snapshot = makeSnapshot([
      ['DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 5 }],
      ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SHERIFF_SPEECH' }],
      ['SHERIFF_SPEECH', { seat: 5, text: '我先过。', speechSource: 'speaker' }],
      [
        'AI_THOUGHT',
        {
          seat: 5,
          phase: 'DAY_SHERIFF_SPEECH',
          decisionAction: 'SPEECH',
          decisionSeq: 3,
          reason: '第一轮先听信息',
        },
        'self:5',
      ],
      ['PHASE_CHANGED', { from: 'DAY_SHERIFF_SPEECH', to: 'DAY_SPEECH' }],
      ['SPEECH', { seat: 5, text: '【系统代发】我先过。', speechSource: 'speaker' }],
      ['SPEECH', { seat: 6, text: '我先过。', speechSource: 'speaker' }],
      ['SPEECH_SKIPPED', { seat: 7 }],
      ['PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SHERIFF_FINAL_SPEECH' }],
      ['SPEECH', { seat: 5, text: '我先过。', speechSource: 'system' }],
      ['PHASE_CHANGED', { from: 'DAY_SHERIFF_FINAL_SPEECH', to: 'DAY_VOTE' }],
      [
        'DEGRADED',
        {
          seat: 5,
          phase: 'DAY_SHERIFF_FINAL_SPEECH',
          reason: 'model-error',
          fallbackText: '我先过。',
          speechSeq: 10,
        },
      ],
      ['PHASE_CHANGED', { from: 'DAY_VOTE', to: 'DAY_PK_SPEECH' }],
      ['SPEECH', { seat: 8, text: '我先过。' }],
      [
        'DEGRADED',
        { seat: 8, phase: 'DAY_PK_SPEECH', reason: 'timeout', fallbackText: '不是这句' },
      ],
    ]);
    const bySeq = (seq: number) => snapshot.timeline.find((entry) => entry.seq === seq);

    expect(bySeq(3)).toMatchObject({
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 5, text: '我先过。', thoughtSeq: 4 },
    });
    expect(bySeq(3)?.degradedSeq).toBeUndefined();
    expect(bySeq(6)).toMatchObject({
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 5, text: '【系统代发】我先过。' },
    });
    expect(bySeq(7)).toMatchObject({
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 6, text: '我先过。' },
    });
    expect(bySeq(8)).toMatchObject({ text: '7 号弃权发言' });
    expect(bySeq(8)?.evidence).toBeUndefined();
    expect(bySeq(10)).toMatchObject({
      day: 1,
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
      speechSource: 'system',
      degradedSeq: 12,
    });
    expect(bySeq(10)?.evidence).toBeUndefined();
    expect(bySeq(12)?.degradation).toMatchObject({
      action: 'speech',
      source: 'system',
      speechSeq: 10,
      reason: 'model-error',
      reasonLabel: '服务暂时不可用',
    });
    expect(bySeq(14)?.speechSource).toBe('uncertain');
    expect(bySeq(14)?.evidence).toBeUndefined();
    expect(bySeq(15)?.degradation).toMatchObject({ action: 'speech', source: 'uncertain' });
    expect(bySeq(15)?.degradation?.speechSeq).toBeUndefined();
    expect(snapshot.degraded).toEqual([12, 15]);
    expect(ReplaySnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('首见系统代发尚未追加 DEGRADED 时即可辨认，且不生成本人证据或动机', () => {
    const snapshot = makeSnapshot([
      ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SPEECH' }],
      ['SPEECH', { seat: 4, text: '我先过。', speechSource: 'system' }],
      [
        'AI_THOUGHT',
        {
          seat: 4,
          phase: 'DAY_SPEECH',
          decisionAction: 'SPEECH',
          decisionSeq: 2,
          reason: '不应配',
        },
        'self:4',
      ],
    ]);
    const entry = snapshot.timeline.find((item) => item.seq === 2);
    expect(entry?.speechSource).toBe('system');
    expect(entry?.degradedSeq).toBeUndefined();
    expect(entry?.evidence).toBeUndefined();
    expect(snapshot.degraded).toEqual([]);
  });
});

describe('RFC-010 AC-11 / RFC-026 AC-6 · 旧记录、矛盾关联、技术字段隔离与投票转场', () => {
  it('无依据旧记录写明动作未知与原因未知，技术字段不进复盘，cancelled 不推断补位', () => {
    const unknownOnly = buildTimeline(
      { seats: [] } as unknown as GameState,
      makeEvents([['DEGRADED', { seat: 4 }]]),
    )[0];
    expect(unknownOnly?.text).toContain('动作未知');
    expect(unknownOnly?.text).toContain('原因未知');
    expect(unknownOnly?.text).not.toMatch(/补票|投票|发言降级|替代发言/);
    expect(unknownOnly?.degradation).toMatchObject({ action: 'unknown', reason: 'unknown' });

    const snapshot = makeSnapshot([
      ['PHASE_CHANGED', { from: 'LOBBY', to: 'NIGHT_WOLF_CHAT' }],
      [
        'DEGRADED',
        {
          seat: 2,
          phase: 'NIGHT_WOLF_CHAT',
          reason: 'chat-timeout-or-error',
          chatSeenThrough: 99,
        },
        'wolves',
      ],
      ['DEGRADED', { seat: 3, phase: 'DAY_VOTE', reason: 'RAW_UPSTREAM_502_SECRET' }],
      ['DEGRADED', { seat: 4, phase: 'DAY_VOTE', reason: 'cancelled' }],
    ]);
    expect(JSON.stringify(snapshot)).not.toMatch(/RAW_UPSTREAM_502_SECRET|chatSeenThrough/);
    expect(snapshot.timeline.find((e) => e.seq === 2)?.degradation?.action).toBe('action');
    expect(snapshot.timeline.find((e) => e.seq === 3)?.degradation).toMatchObject({
      action: 'vote',
      reason: 'unknown',
      reasonLabel: '原因未知',
    });
    expect(snapshot.timeline.find((e) => e.seq === 4)?.text).toContain('本轮已取消');
    expect(snapshot.timeline.find((e) => e.seq === 4)?.text).not.toMatch(/补票|系统代发/);
  });

  it('错引、跨局、投票带短句与末位投票转场入夜均按原事件核对', () => {
    const conflicting = makeSnapshot([
      ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SPEECH' }],
      ['SPEECH', { seat: 5, text: '我先过。', speechSource: 'speaker' }],
      ['DEGRADED', { seat: 5, phase: 'DAY_SPEECH', speechSeq: 2, fallbackText: '我先过。' }],
      ['DEGRADED', { seat: 5, phase: 'DAY_VOTE', speechSeq: 2, fallbackText: '我先过。' }],
    ]);
    expect(conflicting.timeline.find((e) => e.seq === 2)?.evidence).toMatchObject({
      kind: 'speech',
    });
    expect(conflicting.timeline.find((e) => e.seq === 3)?.degradation).toMatchObject({
      action: 'speech',
      source: 'uncertain',
    });
    expect(conflicting.timeline.find((e) => e.seq === 4)?.degradation).toMatchObject({
      action: 'vote',
      source: 'uncertain',
    });
    expect(
      conflicting.timeline.find((e) => e.seq === 4)?.degradation?.fallbackText,
    ).toBeUndefined();

    const crossGame = buildReplaySnapshot(
      { seats: [] } as unknown as GameState,
      makeEvents([
        ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SPEECH' }, 'public', { gameId: 'g1' }],
        ['SPEECH', { seat: 5, text: '我先过。' }, 'public', { gameId: 'g1' }],
        [
          'DEGRADED',
          { seat: 5, phase: 'DAY_SPEECH', speechSeq: 2, fallbackText: '我先过。' },
          'public',
          { gameId: 'g2' },
        ],
      ]),
      { gameId: 'g1', seed: 1, finishedAt: 0 },
    );
    expect(crossGame.timeline.find((e) => e.seq === 3)?.degradation?.speechSeq).toBeUndefined();

    const voteExit = makeSnapshot([
      ['DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }],
      ['PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_VOTE' }],
      ['VOTE_CAST', { seat: 2, target: 3 }, 'self:2'],
      [
        'AI_THOUGHT',
        {
          seat: 2,
          phase: 'DAY_VOTE',
          decisionAction: 'VOTE',
          target: 3,
          decisionSeq: 3,
          reason: '看票',
        },
        'self:2',
      ],
      ['VOTE_CAST', { seat: 3, target: 'abstain' }, 'self:3'],
      [
        'VOTE_REVEALED',
        {
          votes: [
            { seat: 2, target: 3 },
            { seat: 3, target: 'abstain' },
          ],
          countedVotes: [
            { seat: 2, target: 3, halfVotes: 3 },
            { seat: 3, target: 'abstain', halfVotes: 2 },
          ],
          sheriffSeat: 2,
        },
      ],
      ['NIGHT_STARTED', {}],
      ['PHASE_CHANGED', { from: 'DAY_VOTE', to: 'NIGHT_WOLF_CHAT' }],
      ['DEGRADED', { seat: 3, phase: 'DAY_VOTE', reason: 'timeout' }, 'self:3'],
    ]);
    expect(voteExit.timeline.find((e) => e.seq === 9)).toMatchObject({
      day: 1,
      phase: 'DAY_VOTE',
      degradation: { seat: 3, action: 'vote', phase: 'DAY_VOTE', reason: 'timeout' },
    });
  });
});

describe('RFC-010 / RFC-026 · ReplaySnapshotSchema 同步校验与旧格式兼容', () => {
  const base = {
    gameId: 'g',
    seed: 1,
    finishedAt: 10,
    result: 'good' as const,
    winCondition: '狼人全部出局',
    seats: [],
    thoughts: [],
    degraded: [],
  };

  it('旧快照原样解析，白名单剔除额外技术字段与矛盾证据/关联', () => {
    const legacy = {
      ...base,
      timeline: [{ seq: 1, day: 1, phase: 'DAY_SPEECH', text: '旧发言' }],
    };
    expect(ReplaySnapshotSchema.parse(legacy)).toEqual(legacy);

    const parsed = ReplaySnapshotSchema.parse({
      ...base,
      timeline: [
        {
          seq: 1,
          day: 1,
          phase: 'DAY_SPEECH',
          text: '系统代发',
          speechSource: 'system',
          evidence: { kind: 'speech', seat: 5, text: '我先过。', thoughtSeq: 2 },
        },
        {
          seq: 2,
          day: 1,
          phase: 'DAY_SPEECH',
          text: '存疑',
          speechSource: 'uncertain',
          degradedSeq: 3,
          evidence: { kind: 'speech', seat: 5, text: '我先过。' },
        },
        {
          seq: 3,
          day: 1,
          phase: 'DAY_SPEECH',
          text: '原话',
          speechSource: 'speaker',
          degradedSeq: 4,
          evidence: { kind: 'speech', seat: 5, text: '我先过。' },
        },
        {
          seq: 4,
          day: 1,
          phase: 'DAY_SPEECH',
          text: '降级',
          degradation: {
            seat: 5,
            action: 'speech',
            source: 'system',
            speechSeq: 1,
            phase: 'DAY_SPEECH',
            reason: 'timeout',
            reasonLabel: '等待超时',
            fallbackText: '我先过。',
            detail: '说明',
            errorCode: 'TIMEOUT',
            rawResponse: 'SECRET',
          },
        },
      ],
    });
    expect(parsed.timeline[0]?.evidence).toBeUndefined();
    expect(parsed.timeline[1]?.evidence).toBeUndefined();
    expect(parsed.timeline[1]?.degradedSeq).toBeUndefined();
    expect(parsed.timeline[2]?.degradedSeq).toBeUndefined();
    expect(parsed.timeline[2]?.evidence).toEqual({ kind: 'speech', seat: 5, text: '我先过。' });
    expect(JSON.stringify(parsed)).not.toMatch(/errorCode|rawResponse|SECRET/);
  });

  it.each([
    { seat: 0, action: 'speech', reason: 'timeout', reasonLabel: '等待超时', detail: 'x' },
    { seat: 5, action: 'speech', reason: 'RAW_ERR', reasonLabel: 'RAW_ERR', detail: 'x' },
    { seat: 5, action: 'speech', reason: 'timeout', reasonLabel: '伪造说明', detail: 'x' },
    {
      seat: 5,
      action: 'vote',
      reason: 'timeout',
      reasonLabel: '等待超时',
      speechSeq: 2,
      detail: 'x',
    },
    {
      seat: 5,
      action: 'speech',
      source: 'uncertain',
      speechSeq: 2,
      reason: 'timeout',
      reasonLabel: '等待超时',
      detail: 'x',
    },
    {
      seat: 5,
      action: 'vote',
      phase: 'DAY_SPEECH',
      reason: 'timeout',
      reasonLabel: '等待超时',
      detail: 'x',
    },
    {
      seat: 5,
      action: 'vote',
      fallbackText: '我先过。',
      reason: 'timeout',
      reasonLabel: '等待超时',
      detail: 'x',
    },
  ])('拒绝非法或矛盾的 degradation 结构 · %j', (bad) => {
    expect(ReplayDegradationSchema.safeParse(bad).success).toBe(false);
    const parsed = ReplaySnapshotSchema.parse({
      ...base,
      timeline: [{ seq: 2, day: 1, phase: 'DAY_SPEECH', text: '降级', degradation: bad }],
    });
    expect(parsed.timeline[0]?.degradation).toBeUndefined();
  });
});
