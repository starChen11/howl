import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useStreamSession } from '@client/stream-recovery';
import { canAcceptStreamMessage } from '@client/voice-source';

import { buildSpeechLines, buildWolfLines, LIVE_STREAM_LINE_ID } from '@client/app-helpers';
import { initialStreamState, streamReducer } from '@client/use-stream';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';

const text = '我先过。';
const base = { gameId: 'g', ts: 0, visibleTo: 'public' } as const;
const speech = (seq: number, seat = 4, words = text): EventEnvelope => ({
  ...base,
  seq,
  type: 'SPEECH',
  payload: { seat, text: words },
});
const marker = (seq: number): EventEnvelope => ({
  ...base,
  seq,
  type: 'DEGRADED',
  payload: { seat: 4, fallbackText: text },
});
const done = (id: number) => ({ type: 'done', seat: 4, id, text }) as const;
const warning = (id: number) => ({ type: 'degraded', seat: 4, id, fallbackText: text }) as const;

function context(publicEvents: EventEnvelope[]): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_VOTE',
    day: 1,
    aliveSeats: [1, 2, 3, 4],
    deadSeats: [],
    publicEvents,
    privateEvents: [],
    legalTargets: [2, 3, 4],
    pending: 'vote',
    knowledge: {
      teammates: [],
      checks: [],
      canShoot: false,
      knownKillTarget: null,
      potions: { heal: 'used', poison: 'used' },
    },
  };
}

it.each(['villager', 'witch'] as const)(
  '先收到女巫私密补位，等首份投影确认 %s 身份再判断是否告警',
  (role) => {
    let view: ProjectedContext | null = null;
    let send: (message: StreamMessage) => void = () => {
      throw new Error('订阅未建立');
    };
    const args: Parameters<typeof useStreamSession>[0] = {
      gameId: 'g',
      replayReady: false,
      loadSnapshot: async () => null,
      api: {
        openStream: (_id, receive) => {
          send = receive;
          return () => {};
        },
      },
      acceptMessage: (message) => canAcceptStreamMessage(message, view),
    };
    const hook = renderHook(() => useStreamSession(args));
    try {
      act(() =>
        send({
          type: 'degraded',
          seat: 1,
          phase: 'NIGHT_WITCH',
          reason: 'timeout',
          id: 8,
          consecutive: 3,
        }),
      );
      expect(hook.result.current.stream.warned).toBe(false);
      expect(hook.result.current.stream.latestFallback).toBeNull();
      const start = context([]);
      view = { ...start, self: { ...start.self, role }, phase: 'NIGHT', pending: null };
      act(() => hook.result.current.observeVersion(7));
      expect(hook.result.current.stream.warned).toBe(role === 'witch');
      expect(hook.result.current.stream.latestFallback?.seat).toBe(
        role === 'witch' ? 1 : undefined,
      );
    } finally {
      hook.unmount();
    }
  },
);

function lines(publicEvents: EventEnvelope[], ...messages: StreamMessage[]) {
  const view = context(publicEvents);
  const stream = messages.reduce((state, m) => streamReducer(state, m), initialStreamState);
  return buildSpeechLines(
    view,
    new Map([
      [63, '第 1 天'],
      [65, '第 1 天'],
    ]),
    stream,
  );
}

const markers = (rows: ReturnType<typeof lines>) =>
  rows.filter((row) => row.degraded).map((row) => row.id);

const doubtful: EventEnvelope = {
  ...speech(63),
  payload: { seat: 4, text, speechSource: 'uncertain' },
};
it('普通发言的旧凭据迟到，不给同文归票加标记', () => {
  const fault = { ...warning(67), phase: 'DAY_SPEECH' } as const;
  const history = [doubtful, speech(65)];
  const snapshot = [...history, { ...marker(67), payload: fault }];
  for (const result of [lines(snapshot), lines(snapshot, fault), lines(history, done(65), fault)]) {
    expect(result.map((r) => r.id)).toEqual([63, 65]);
    expect(result[0]?.speechSource).toBe('uncertain');
    expect(markers(result)).toEqual([]);
  }
});

it('补发公告没有发言序号且正文矛盾时，保留已经核实的存疑行，不另造一句', () => {
  const fault = { ...warning(67), phase: 'DAY_SPEECH', fallbackText: '不是这一句' } as const;
  const snapshot = [doubtful, { ...marker(67), payload: fault }];
  expect(lines(snapshot, fault)).toEqual(lines(snapshot));
  expect(lines(snapshot, done(63), fault)).toEqual(lines(snapshot));
});

describe('C-406 · 用事件序号保留原话和补位位置', () => {
  it('第一帧、刷新和迟到公告都只标记原序号，保留同席同文与来源存疑记录', () => {
    const record = (seq: number, speechSource: 'system' | 'speaker' | 'uncertain') => ({
      ...speech(seq),
      payload: { seat: 4, text, speechSource },
    });
    const events = [record(63, 'system'), record(65, 'speaker'), record(66, 'uncertain')];
    const notice = { ...warning(71), speechSeq: 63 } as const;
    expect(markers(lines([], { ...done(63), speechSource: 'system' }))).toEqual([
      LIVE_STREAM_LINE_ID,
    ]);
    for (const rows of [
      lines(events),
      lines(events, notice),
      lines([...events, { ...marker(71), payload: notice }]),
    ]) {
      expect(rows.map((row) => row.id)).toEqual([63, 65, 66]);
      expect(markers(rows)).toEqual([63]);
      expect(rows[2]?.speechSource).toBe('uncertain');
    }
  });

  it.each(['SPEECH_SKIPPED', 'SHERIFF_SPEECH_SKIPPED', 'LAST_WORDS_SKIPPED'] as const)(
    '%s 投影已过麦，不再显示同序号的残稿',
    (type) => {
      const event: EventEnvelope = { ...base, seq: 66, type, payload: { seat: 4 } };
      const partial = { type: 'delta', seat: 4, id: 66, text: '输入中' } as const;
      const expected = type === 'LAST_WORDS_SKIPPED' ? [63] : [63, 66];
      const settled = lines([speech(63), event], partial);
      expect(settled.map((row) => row.id)).toEqual(expected);
      expect(settled.filter((row) => row.kind !== 'skip').map((row) => row.id)).toEqual([63]);
      expect(settled.some((row) => row.text.includes('输入中'))).toBe(false);
      const next = lines([speech(63), event], { ...partial, id: 67 });
      expect(next.map((row) => row.id)).toEqual([...expected, LIVE_STREAM_LINE_ID]);
      expect(next.filter((row) => row.kind !== 'skip').map((row) => row.id)).toEqual([
        63,
        LIVE_STREAM_LINE_ID,
      ]);
    },
  );
  it.each([
    ['两次正常', false, false],
    ['只补普通发言', true, false],
    ['只补归票', false, true],
    ['两次各自补位', true, true],
  ] as const)('%s，同文的发言和归票都能找到', (_, first, second) => {
    const events = [
      speech(63),
      ...(first ? [marker(64)] : []),
      speech(65),
      ...(second ? [marker(67)] : []),
    ];
    const expected = [...(first ? [63] : []), ...(second ? [65] : [])];
    for (const rows of [lines(events), lines(events, done(65), ...(second ? [warning(67)] : []))]) {
      expect(rows.map((row) => [row.id, row.seat, row.text, row.when])).toEqual([
        [63, 4, text, '第 1 天'],
        [65, 4, text, '第 1 天'],
      ]);
      expect(markers(rows)).toEqual(expected);
    }
  });

  it('间隔异文和另一人的同文，补位只属于刚完成的归票', () => {
    const election: EventEnvelope = { ...speech(33), type: 'SHERIFF_SPEECH' };
    const events = [election, speech(41, 3), speech(63, 4, '我怀疑 8 号。'), speech(65)];
    for (const history of [events, [...events, marker(67)]]) {
      const rows = lines(history, done(65), warning(67));
      expect(rows.map((row) => row.id)).toEqual([33, 41, 63, 65]);
      expect(rows[0]?.tag).toBe('竞选发言');
      expect(rows[2]?.text).toBe('我怀疑 8 号。');
      expect(markers(rows)).toEqual([65]);
    }
  });

  it('投影慢一拍时先留临时行，收到同序号后合并，旧话不变', () => {
    const old = [speech(63)];
    const partial = { type: 'delta', seat: 4, id: 65, text: '我先' } as const;
    const pending = [done(65), warning(67)];
    for (const message of [partial, done(65)]) {
      expect(lines(old, message).map((r) => r.id)).toEqual([63, LIVE_STREAM_LINE_ID]);
      const settled = lines([...old, speech(65)], message);
      expect(settled.map((r) => [r.id, r.text])).toEqual([
        [63, text],
        [65, text],
      ]);
    }
    const early = lines(old, ...pending);
    expect(early.map((r) => r.id)).toEqual([63, LIVE_STREAM_LINE_ID]);
    expect(markers(early)).toEqual([LIVE_STREAM_LINE_ID]);
    expect(markers(lines([...old, speech(65)], ...pending))).toEqual([65]);
  });

  it('重放一条公告只标当时的原话，不改后来的同文遗言或重复添加正文', () => {
    const last: EventEnvelope = { ...speech(80), type: 'LAST_WORDS' };
    const events = [speech(63), speech(63), last];
    const rows = lines(events, warning(64));
    expect(rows.map((row) => [row.id, row.tag])).toEqual([
      [63, undefined],
      [80, '遗言'],
    ]);
    expect(markers(rows)).toEqual([63]);
    expect(markers(lines(events, done(80), warning(81)))).toEqual([80]);
    expect(markers(lines(events, { type: 'degraded', id: 81, seat: 4 }))).toEqual([]);
  });

  it('同局校验、明确 speechSeq 关联与私密降级不混入公开发言', () => {
    const view: ProjectedContext = {
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'DAY_VOTE',
      day: 1,
      aliveSeats: [1, 2, 3, 4],
      deadSeats: [],
      publicEvents: [
        speech(63, 4, text),
        { ...speech(64, 4, '跨局发言'), gameId: 'other' },
        {
          ...marker(66),
          payload: { seat: 4, phase: 'DAY_SPEECH', speechSeq: 63, fallbackText: text },
        },
        speech(67, 4, '冲突原文'),
        {
          ...marker(68),
          payload: { seat: 4, phase: 'DAY_SPEECH', speechSeq: 67, fallbackText: text },
        },
      ],
      privateEvents: [
        {
          ...base,
          seq: 12,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 2, text: '先刀 6 号', round: 'night-chat' },
        },
        {
          ...base,
          seq: 13,
          type: 'DEGRADED',
          visibleTo: 'wolves',
          payload: { seat: 3, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
        },
        {
          ...base,
          gameId: 'other',
          seq: 14,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 2, text: '跨局私聊', round: 'night-chat' },
        },
      ],
      legalTargets: [2, 3, 4],
      pending: 'vote',
      knowledge: {
        teammates: [2, 3],
        checks: [],
        canShoot: false,
        knownKillTarget: null,
        potions: { heal: 'used', poison: 'used' },
      },
    };
    const privateDegraded = streamReducer(initialStreamState, {
      type: 'degraded',
      id: 70,
      seat: 3,
      phase: 'NIGHT_WOLF_CHAT',
      fallbackText: '私密短句',
    });
    const publicRows = buildSpeechLines(view, new Map(), privateDegraded, 'g');
    expect(publicRows.map((row) => [row.id, row.speechSource, row.degraded])).toEqual([
      [63, 'system', true],
      [67, 'uncertain', undefined],
    ]);
    const wolfRows = buildWolfLines(
      view,
      new Map([
        [12, '第 1 夜'],
        [13, '第 1 夜'],
      ]),
      'g',
    );
    expect(wolfRows.map((row) => [row.id, row.speechSource])).toEqual([
      [12, undefined],
      [13, 'system'],
    ]);
    expect(wolfRows[1]?.text).toContain('等待超时');
  });

  it('未定稿残句直遇 degraded 时清空草稿，且不借用上一段不同正文发言的 speechId', () => {
    let draft = streamReducer(initialStreamState, {
      type: 'delta',
      id: 36,
      seat: 3,
      text: '半截残句',
    });
    draft = streamReducer(draft, {
      type: 'degraded',
      id: 37,
      seat: 3,
      phase: 'DAY_SPEECH',
      fallbackText: text,
      speechSeq: 36,
    });
    expect(draft.text).toBe('');
    expect(draft.speechId).toBe(36);
    expect(draft.fallbackSpeechSeq).toBe(36);

    let prior = streamReducer(initialStreamState, {
      type: 'done',
      id: 63,
      seat: 4,
      text: '真实长文',
    });
    prior = streamReducer(prior, { type: 'degraded', id: 67, seat: 4, fallbackText: text });
    expect(prior.speechId).toBeNull();
  });

  it('只保留同局公开的普通与警长过麦为中性记录，不被降级或流式终稿改写', () => {
    const publicEvents: EventEnvelope[] = [
      { ...base, seq: 61, type: 'SHERIFF_SPEECH_SKIPPED', payload: { seat: 2 } },
      speech(63, 4, text),
      { ...base, seq: 64, type: 'SPEECH_SKIPPED', payload: { seat: 4 } },
      { ...base, seq: 64, type: 'SPEECH_SKIPPED', payload: { seat: 4 } },
      { ...base, seq: 65, type: 'LAST_WORDS_SKIPPED', payload: { seat: 4 } },
      {
        ...base,
        seq: 66,
        type: 'DEGRADED',
        payload: { seat: 4, phase: 'DAY_SPEECH', speechSeq: 64, fallbackText: '4 号过麦' },
      },
      {
        ...base,
        seq: 67,
        type: 'DEGRADED',
        payload: { seat: 4, fallbackText: '4 号过麦' },
      },
      { ...base, seq: 68, type: 'SPEECH_SKIPPED', visibleTo: 'wolves', payload: { seat: 3 } },
      { ...base, gameId: 'other', seq: 69, type: 'SPEECH_SKIPPED', payload: { seat: 3 } },
    ];
    const stream = streamReducer(initialStreamState, {
      type: 'degraded',
      id: 70,
      seat: 4,
      phase: 'DAY_SPEECH',
      speechSeq: 64,
      fallbackText: '4 号过麦',
    });
    const rows = buildSpeechLines(
      context(publicEvents),
      new Map([
        [61, '第 1 天'],
        [63, '第 1 天'],
        [64, '第 1 天'],
      ]),
      stream,
      'g',
    );
    expect(rows).toEqual([
      { id: 61, seat: 2, kind: 'skip', text: '2 号跳过竞选发言', when: '第 1 天' },
      { id: 63, seat: 4, text, when: '第 1 天' },
      { id: 64, seat: 4, kind: 'skip', text: '4 号过麦', when: '第 1 天' },
    ]);
  });
});
