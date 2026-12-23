import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import type { Decider } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

type Deps = Awaited<ReturnType<typeof table>>['deps'];

/** 只推进本夜狼聊。玩家发完指定消息后准备，三名狼都应顺利进入狼票。 */
async function discuss(deps: Deps, decide: Decider, playerMessages: string[] = []) {
  let read = 0;
  const { record } = await runGame({
    ...deps,
    decide,
    wolfAiReady: 'model',
    phaseTimers: DEFAULT_PHASE_TIMERS,
    input: {
      async read() {
        if (read > playerMessages.length) throw new Error('准备后仍然等待');
        const text = playerMessages[read++];
        return text === undefined ? { kind: 'skip' } : { kind: 'speak', text };
      },
      close() {},
    },
  });
  const { events } = record;
  expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  expect(events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
  expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
  const chats = events
    .filter((e) => e.type === 'WOLF_CHAT_POSTED')
    .map((e) => e.payload as GameEventMap['WOLF_CHAT_POSTED']);
  const thoughts = events
    .filter((e) => e.type === 'AI_THOUGHT')
    .map((e) => e.payload as GameEventMap['AI_THOUGHT']);
  return {
    messages: (seat: SeatId) => chats.filter((chat) => chat.seat === seat).map((chat) => chat.text),
    reasons: thoughts.map(({ seat, decisionAction, reason }) => [seat, decisionAction, reason]),
  };
}

describe('C-453 · 开场、跟聊和收尾共用每席本夜已采纳的发言', () => {
  it.each([1, 2] as const)(
    '玩家坐 %i 号，最终意见与上句相同，只保留开场及其理由',
    async (player) => {
      const { deps } = await table('NIGHT_WOLF_CHAT', player);
      const wolves = player === 1 ? ([4, 8] as const) : ([1, 4, 8] as const);
      const final: number[] = [];
      const opened = new Set<number>();
      const decide = modelAgent(deps.gameId, ({ ctx, instruction }) => {
        const seat = ctx.self.seat;
        if (instruction !== undefined) final.push(seat);
        const reason = opened.has(seat) ? '重复结论' : `${seat} 号开场`;
        opened.add(seat);
        return { action: 'chat', speech: '刀五', reason };
      });
      const { messages, reasons } = await discuss(deps, decide, player === 1 ? ['听到了'] : []);
      expect(final).toEqual(wolves);
      for (const seat of wolves) expect(messages(seat)).toEqual(['刀五']);
      expect(reasons).toEqual(wolves.map((seat) => [seat, 'WOLF_CHAT', `${seat} 号开场`]));
    },
  );

  it('玩家可连续发五条同文，每名 AI 连开场和最终意见合计三条，不记第四条理由', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 1);
    const attempts: Partial<Record<SeatId, number>> = {};
    const decide = modelAgent(deps.gameId, ({ ctx }) => {
      const seat = ctx.self.seat;
      const turn = (attempts[seat] ?? 0) + 1;
      attempts[seat] = turn;
      return { action: 'chat', speech: `提议 ${turn}`, reason: `依据 ${turn}` };
    });
    const lines = Array<string>(5).fill('还有别的建议吗');
    const { messages, reasons } = await discuss(deps, decide, lines);
    expect(messages(1)).toEqual(lines);
    for (const seat of [4, 8] as const) {
      expect(messages(seat)).toEqual(['提议 1', '提议 2', '提议 3']);
      expect(reasons.filter(([owner]) => owner === seat)).toEqual(
        [1, 2, 3].map((turn) => [seat, 'WOLF_CHAT', `依据 ${turn}`]),
      );
    }
    expect(reasons).toHaveLength(6);
  });

  it('恢复时已发三条的 4 号不再发言，已有开场的 8 号仍可给出不同的最终意见', async () => {
    const { deps, play } = await table('NIGHT_WOLF_CHAT', 1);
    for (const text of ['甲', '乙', '丙'])
      await play({ type: 'WOLF_CHAT', ts: Date.now(), seat: 4, text });
    await play({ type: 'WOLF_CHAT', ts: Date.now(), seat: 8, text: '先观察' });
    const openings: number[] = [];
    const decide = modelAgent(deps.gameId, ({ ctx, instruction }) => {
      if (instruction === undefined) openings.push(ctx.self.seat);
      return { action: 'chat', speech: '换个目标', reason: '有新信息' };
    });
    const { messages, reasons } = await discuss(deps, decide);
    expect(messages(4)).toEqual(['甲', '乙', '丙']);
    expect(messages(8)).toEqual(['先观察', '换个目标']);
    expect(openings).toEqual([]);
    expect(reasons).toEqual([[8, 'WOLF_CHAT', '有新信息']]);
  });

  it('按实际可见的 500 字比较同文，空白不算消息，合法准备仍有本人理由', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 2);
    const prefix = '查'.repeat(500);
    const decide = modelAgent(deps.gameId, ({ ctx, instruction }) => {
      const opening = instruction === undefined;
      if (ctx.self.seat === 1)
        return {
          action: 'chat',
          speech: prefix + (opening ? '甲' : '乙'),
          reason: opening ? '首句' : '重复',
        };
      if (ctx.self.seat === 4 && !opening) return { action: 'ready', reason: '没有补充' };
      if (ctx.self.seat === 8 && opening) return { action: 'chat', speech: '刀五', reason: '首选' };
      return { action: 'chat', speech: '  \t ', reason: '空白' };
    });
    const { messages, reasons } = await discuss(deps, decide);
    expect(messages(1)).toEqual([prefix]);
    expect(messages(4)).toEqual([]);
    expect(messages(8)).toEqual(['刀五']);
    expect(reasons).toEqual([
      [1, 'WOLF_CHAT', '首句'],
      [8, 'WOLF_CHAT', '首选'],
      [4, 'WOLF_READY', '没有补充'],
    ]);
  });
});

describe('C-455 · 开场前后实际读到的本夜消息', () => {
  it.each([
    ['4 号等待开场回复时', 4, [1, 4, 8], [8, 4]],
    ['8 号等待开场回复时', 8, [4, 1, 8], [4, 8]],
    ['开场后', null, [4, 8, 1], [4, 8]],
  ] as const)(
    '%s收到玩家消息，4、8 号各读到一次',
    async (_when, waitingSeat, chatOrder, readers) => {
      const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
      const text = '我想刀六';
      const seen: number[] = [];
      const agent = modelAgent(deps.gameId, ({ ctx }) => {
        const read = ctx.privateEvents.some(
          (e) =>
            e.type === 'WOLF_CHAT_POSTED' &&
            (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text === text,
        );
        if (read) seen.push(ctx.self.seat);
        return { action: 'chat', speech: '刀五', reason: read ? '考虑后维持原判' : '开场' };
      });
      let sent = false;
      const { record } = await runGame({
        ...deps,
        wolfAiReady: 'model',
        wolfChatMs: 10_000,
        async decide(input) {
          // 投影已经取出，但该席还没有交动作。若是 4 号，8 号开场就能看到这条消息。
          if (input.seat === waitingSeat && !sent) {
            const game = await deps.registry.getGame(deps.gameId);
            if (!game) throw new Error('对局丢失');
            const result = await deps.registry.submit(
              deps.session,
              game,
              { type: 'WOLF_CHAT', seat: 1, text, ts: start },
              deps.registry.stateOf(game).seq,
            );
            if (!result.ok) throw new Error(result.code);
            sent = true;
          }
          return agent(input);
        },
        input: {
          async read() {
            if (!sent) {
              sent = true;
              return { kind: 'speak', text };
            }
            if (Date.now() >= start + 10_000) throw new Error('到期仍然等待');
            vi.setSystemTime(start + 10_000);
            return { kind: 'timeout', text: '' };
          },
          close() {},
        },
      });
      expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
      const chats = record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED');
      expect(chats.map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).seat)).toEqual(
        chatOrder,
      );
      expect(seen).toEqual(readers);
    },
  );
});
