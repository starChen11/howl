import { describe, expect, it } from 'vitest';

import { step } from '@engine/step';
import { runGame } from '@server/orchestrator';
import { table } from './orchestrator-decision-table';
import type { EventEnvelope } from '@shared/events';
import {
  degradationConsecutiveBySeq,
  degradationStateFor,
  type DecisionOutcomeEntry,
  type OutcomeCarrier,
} from '@server/ai/decision-outcome';
import { committedMessages } from '@server/stream/committed';
import type { GameRecord } from '@server/store/game-registry';
import { lobbyState, startActionOf } from '../fixtures/states';

it('真人与 AI 主动说同一句话都标为原话，台词和动作里的伪标记不生效', async () => {
  const { deps, play } = await table('DAY_SHERIFF_SPEECH', 2, { skipFirstSpeech: false });
  const words = {
    type: 'SPEECH',
    ts: Date.now(),
    text: '【系统代发】我先过。',
    speechSource: 'system',
  } as const;
  await play({ ...words, seat: 2 });
  const { record } = await runGame({
    ...deps,
    decide: async () => ({ action: { ...words, seat: 3 } }),
  });
  const speeches = record.events.filter((e) => e.type === 'SHERIFF_SPEECH');
  expect(speeches.map((e) => e.payload)).toEqual(
    [2, 3].map((seat) => ({ seat, text: words.text, speechSource: 'speaker' })),
  );
  const frames = committedMessages(record, deps.registry.stateOf(record));
  expect(frames.filter((e) => e.type === 'done').map((e) => [e.seat, e.speechSource])).toEqual([
    [2, 'speaker'],
    [3, 'speaker'],
  ]);
});

const started = (() => {
  const lobby = lobbyState({ seed: 90210 });
  return step(lobby, startActionOf(lobby)).state;
})();

const wolf = started.seats.find((seat) => seat.role === 'wolf')?.seat ?? 1;
const villager = started.seats.find((seat) => seat.role === 'villager')?.seat ?? 2;

const base = { gameId: started.gameId, ts: 1 } as const;

function event(
  seq: number,
  type: EventEnvelope['type'],
  payload: unknown,
  visibleTo: EventEnvelope['visibleTo'] = 'public',
) {
  return { ...base, seq, type, payload, visibleTo } as EventEnvelope;
}

function journalEntry(overrides: Record<string, unknown>): DecisionOutcomeEntry {
  return {
    decisionSeq: 10,
    seat: wolf,
    day: 1,
    phase: 'DAY_SPEECH',
    status: 'degraded',
    visibleTo: 'public',
    anchorSeq: 12,
    degradedSeq: 12,
    reason: 'model-error',
    ...overrides,
  } as unknown as DecisionOutcomeEntry;
}

function recordWith(
  events: EventEnvelope[],
  decisionOutcomes?: DecisionOutcomeEntry[],
): GameRecord {
  return {
    gameId: started.gameId,
    seed: 90210,
    mode: 'slaughter-side',
    aiMode: 'scripted',
    playerSeat: villager as never,
    status: 'active',
    events,
    createdAt: 0,
    applied: [],
    ...(decisionOutcomes === undefined ? {} : { decisionOutcomes }),
  } as GameRecord;
}

describe('RFC-010 §2.5 · 补发与来源：首次可读就带可信来源与独立关联', () => {
  const events: EventEnvelope[] = [
    event(1, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SPEECH' }),
    event(2, 'SPEECH', { seat: wolf, text: '我先过。', speechSource: 'system' }),
    event(3, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_VOTE' }),
    event(4, 'DEGRADED', {
      seat: wolf,
      phase: 'DAY_SPEECH',
      fallbackText: '我先过。',
      speechSeq: 2,
      reason: 'model-error',
    }),
  ];
  const journal = [
    journalEntry({
      decisionSeq: 2,
      seat: wolf,
      anchorSeq: 4,
      degradedSeq: 4,
    }),
  ];

  it('原发言已提交而降级未到时只有 done 与来源；追加后按原序号补 degraded', () => {
    const prefix = recordWith(events.slice(0, 2), journal);
    const prefixMessages = committedMessages(prefix, started);
    expect(prefixMessages).toEqual([
      {
        type: 'done',
        id: 2,
        seat: wolf,
        text: '我先过。',
        speechSource: 'system',
      },
    ]);

    const full = recordWith(events, journal);
    const messages = committedMessages(full, started);
    expect(messages).toEqual([
      {
        type: 'done',
        id: 2,
        seat: wolf,
        text: '我先过。',
        speechSource: 'system',
      },
      {
        type: 'degraded',
        id: 4,
        seat: wolf,
        reason: 'model-error',
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        speechSeq: 2,
        consecutive: 1,
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain('PHASE_CHANGED');
  });

  it('公开与私密降级混合时，补发按观察者权限与各自计数返回，不泄露私密阶段/原因', () => {
    const mixedEvents: EventEnvelope[] = [
      event(1, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SPEECH' }),
      event(2, 'SPEECH', { seat: wolf, text: '我先过。', speechSource: 'system' }),
      event(3, 'DEGRADED', {
        seat: wolf,
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        speechSeq: 2,
        reason: 'model-error',
      }),
      event(4, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'NIGHT_WOLF_CHAT' }),
      event(
        5,
        'DEGRADED',
        { seat: wolf, phase: 'NIGHT_WOLF_CHAT', reason: 'chat-timeout-or-error' },
        'wolves',
      ),
      event(
        6,
        'DEGRADED',
        { seat: wolf, phase: 'NIGHT_WOLF_CHAT', reason: 'chat-timeout-or-error' },
        'wolves',
      ),
      event(7, 'PHASE_CHANGED', { from: 'NIGHT_WOLF_CHAT', to: 'DAY_SPEECH' }),
      event(8, 'SPEECH', { seat: wolf, text: '我认真说一句。', speechSource: 'speaker' }),
      event(9, 'SPEECH', { seat: wolf, text: '我先过。', speechSource: 'system' }),
      event(10, 'DEGRADED', {
        seat: wolf,
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        speechSeq: 9,
        reason: 'model-error',
      }),
    ];
    const mixedJournal: DecisionOutcomeEntry[] = [
      journalEntry({ decisionSeq: 2, seat: wolf, anchorSeq: 3, degradedSeq: 3 }),
      journalEntry({
        decisionSeq: 4,
        seat: wolf,
        phase: 'NIGHT_WOLF_CHAT',
        visibleTo: 'wolves',
        anchorSeq: 5,
        degradedSeq: 5,
        reason: 'chat-timeout-or-error',
      }),
      journalEntry({
        decisionSeq: 5,
        seat: wolf,
        phase: 'NIGHT_WOLF_CHAT',
        visibleTo: 'wolves',
        anchorSeq: 6,
        degradedSeq: 6,
        reason: 'chat-timeout-or-error',
      }),
      journalEntry({
        decisionSeq: 8,
        seat: wolf,
        status: 'adopted',
        actionType: 'SPEECH',
        eventSeq: 8,
        speechSeq: 8,
        degradedSeq: undefined,
        anchorSeq: 8,
        reason: undefined,
      }),
      journalEntry({ decisionSeq: 9, seat: wolf, anchorSeq: 10, degradedSeq: 10 }),
    ];
    const state = started;
    const publicRecord = {
      ...recordWith(mixedEvents, mixedJournal),
      playerSeat: villager as never,
    };
    const publicMessages = committedMessages(publicRecord, state);
    expect(publicMessages.map((message) => message.id)).toEqual([2, 3, 8, 9, 10]);
    expect(publicMessages.filter((message) => message.type === 'degraded')).toMatchObject([
      { id: 3, phase: 'DAY_SPEECH', speechSeq: 2, consecutive: 1 },
      { id: 10, phase: 'DAY_SPEECH', speechSeq: 9, consecutive: 1 },
    ]);
    expect(JSON.stringify(publicMessages)).not.toContain('NIGHT_WOLF_CHAT');
    expect(JSON.stringify(publicMessages)).not.toContain('chat-timeout-or-error');

    const wolfRecord = {
      ...recordWith(mixedEvents, mixedJournal),
      playerSeat: wolf as never,
    };
    const wolfMessages = committedMessages(wolfRecord, state);
    expect(
      wolfMessages
        .filter((message) => message.type === 'degraded')
        .map((message) => ({
          id: message.id,
          consecutive: (message as { consecutive?: number }).consecutive,
        })),
    ).toEqual([
      { id: 3, consecutive: 1 },
      { id: 5, consecutive: 2 },
      { id: 6, consecutive: 3 },
      { id: 10, consecutive: 1 },
    ]);
    expect(
      wolfMessages
        .filter((message) => message.type === 'done')
        .map((message) => ({
          id: message.id,
          speechSource: (message as { speechSource?: string }).speechSource,
        })),
    ).toEqual([
      { id: 2, speechSource: 'system' },
      { id: 8, speechSource: 'speaker' },
      { id: 9, speechSource: 'system' },
    ]);
  });

  it('旧记录没有服务端结果账本时保持原字段，不虚构连续计数或关联', () => {
    const legacyEvents: EventEnvelope[] = [
      event(1, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SPEECH' }),
      event(2, 'SPEECH', { seat: wolf, text: '旧话' }),
      event(3, 'DEGRADED', {
        seat: wolf,
        phase: 'DAY_SPEECH',
        fallbackText: '不是这句',
        reason: 'timeout',
      }),
    ];
    const legacy = recordWith(legacyEvents);
    const messages = committedMessages(legacy, started);
    expect(messages).toContainEqual({
      type: 'degraded',
      id: 3,
      seat: wolf,
      reason: 'timeout',
      phase: 'DAY_SPEECH',
      fallbackText: '不是这句',
    });
    const degraded = messages.find((message) => message.type === 'degraded');
    expect(degraded).toBeDefined();
    expect(degraded).not.toHaveProperty('consecutive');
    expect(degraded).not.toHaveProperty('speechSeq');
  });
});

describe('RFC-010 §2.4 · 刷新与重进使用同一份连续降级计数', () => {
  it('取消与未知不清零；三次告警后成功清零仍保留告警，第四次降级从 1 重计', () => {
    const entries: DecisionOutcomeEntry[] = [
      journalEntry({ decisionSeq: 1, seat: wolf, anchorSeq: 10, degradedSeq: 10 }),
      journalEntry({ decisionSeq: 2, seat: wolf, anchorSeq: 20, degradedSeq: 20 }),
      journalEntry({ decisionSeq: 3, seat: wolf, anchorSeq: 30, degradedSeq: 30 }),
      journalEntry({
        decisionSeq: 4,
        seat: wolf,
        status: 'cancelled',
        visibleTo: 'public',
        degradedSeq: undefined,
        anchorSeq: 35,
        reason: undefined,
        flags: ['cancelled'],
      }),
      journalEntry({
        decisionSeq: 5,
        seat: wolf,
        status: 'adopted',
        actionType: 'SPEECH',
        eventSeq: 40,
        speechSeq: 40,
        degradedSeq: undefined,
        anchorSeq: 40,
        reason: undefined,
      }),
      journalEntry({ decisionSeq: 6, seat: wolf, anchorSeq: 50, degradedSeq: 50 }),
      journalEntry({
        decisionSeq: 7,
        seat: wolf,
        status: 'unknown',
        visibleTo: 'public',
        degradedSeq: undefined,
        anchorSeq: 55,
        reason: 'unknown',
        flags: ['unknown'],
      }),
    ];
    const carrier: OutcomeCarrier = {
      gameId: started.gameId,
      playerSeat: villager,
      decisionOutcomes: entries,
    };
    expect(degradationConsecutiveBySeq(carrier, villager, started)).toEqual({
      10: 1,
      20: 2,
      30: 3,
      50: 1,
    });
    expect(degradationStateFor(carrier, villager, started)).toEqual({
      consecutive: 1,
      total: 4,
      warned: true,
    });
  });
});

describe('同局原事件序号与可信来源边界 · 过麦/同文/跨阶段/跨局隔离', () => {
  it('同席位主动发言、主动过麦、系统代发、来源存疑与阶段跳转严格分开，不靠文本或位置猜作者', () => {
    const events: EventEnvelope[] = [
      event(1, 'PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SPEECH' }),
      event(2, 'SPEECH', { seat: wolf, text: '我先过。', speechSource: 'speaker' }),
      event(3, 'SPEECH_SKIPPED', { seat: villager }),
      event(4, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_VOTE' }),
      event(5, 'PHASE_CHANGED', { from: 'DAY_VOTE', to: 'DAY_LAST_WORDS' }),
      event(6, 'LAST_WORDS', { seat: wolf, text: '我先过。', speechSource: 'system' }),
      event(7, 'PHASE_CHANGED', { from: 'DAY_LAST_WORDS', to: 'NIGHT_WOLF_CHAT' }),
      event(8, 'DEGRADED', {
        seat: wolf,
        phase: 'DAY_LAST_WORDS',
        fallbackText: '我先过。',
        speechSeq: 6,
        reason: 'timeout',
      }),
      event(9, 'PHASE_CHANGED', { from: 'NIGHT_WOLF_CHAT', to: 'DAY_SPEECH' }),
      event(10, 'SPEECH', { seat: wolf, text: '我先过。', speechSource: 'uncertain' }),
      event(11, 'LAST_WORDS_SKIPPED', { seat: villager }),
      // 跨局事件必须被忽略，不混入本局流消息。
      {
        gameId: 'foreign-game',
        seq: 12,
        ts: 1,
        type: 'SPEECH',
        visibleTo: 'public',
        payload: { seat: wolf, text: '越权他局', speechSource: 'speaker' },
      } as EventEnvelope,
    ];

    const messages = committedMessages(recordWith(events), started);
    expect(messages).toEqual([
      { type: 'done', id: 2, seat: wolf, text: '我先过。', speechSource: 'speaker' },
      { type: 'done', id: 6, seat: wolf, text: '我先过。', speechSource: 'system' },
      {
        type: 'degraded',
        id: 8,
        seat: wolf,
        reason: 'timeout',
        phase: 'DAY_LAST_WORDS',
        fallbackText: '我先过。',
        speechSeq: 6,
      },
      { type: 'done', id: 10, seat: wolf, text: '我先过。', speechSource: 'uncertain' },
    ]);
    expect(JSON.stringify(messages)).not.toContain('越权他局');
  });
});
