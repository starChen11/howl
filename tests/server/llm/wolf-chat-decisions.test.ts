import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import type { Decider } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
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

/** 模拟通道路由在 AI 等待回复期间直接提交玩家的发言或准备。 */
async function submitPlayer(deps: Deps, text?: string) {
  const game = await deps.registry.getGame(deps.gameId);
  if (!game) throw new Error('对局丢失');
  const ts = Date.now();
  const result = await deps.registry.submit(
    deps.session,
    game,
    text === undefined
      ? { type: 'WOLF_READY', seat: 1, ts }
      : { type: 'WOLF_CHAT', seat: 1, text, ts },
    deps.registry.stateOf(game).seq,
  );
  if (!result.ok) throw new Error(result.code);
  if (result.events.some((event) => event.type === 'REJECTED')) throw new Error('玩家操作被拒绝');
}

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

describe.each([false, true])(
  'C-455、C-456 · 开场前后实际读到的本夜消息，重启循环 %s',
  (restart) => {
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
        const makeAgent = () =>
          modelAgent(deps.gameId, ({ ctx }) => {
            const read = ctx.privateEvents.some(
              (e) =>
                e.type === 'WOLF_CHAT_POSTED' &&
                (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text === text,
            );
            if (read) seen.push(ctx.self.seat);
            return { action: 'chat', speech: '刀五', reason: read ? '考虑后维持原判' : '开场' };
          });
        let sent = false;
        // 在第一条未读消息送达之前打断，或在 4 号已读并回复同文后打断。
        const stopAfter = waitingSeat === null ? 3 : 2;
        const stop = new Error('模拟中断');
        let stopped = false;
        const run = () => {
          const agent = makeAgent();
          return runGame({
            ...deps,
            wolfAiReady: 'model',
            wolfChatMs: 10_000,
            async decide(input) {
              if (restart && !stopped && callsOf(deps.gameId).length === stopAfter) throw stop;
              // 投影已经取出，但该席还没有交动作。若是 4 号，8 号开场就能看到这条消息。
              if (input.seat === waitingSeat && !sent) {
                await submitPlayer(deps, text);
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
        };
        if (restart) {
          await expect(run()).rejects.toBe(stop);
          stopped = true;
        }
        const { record } = await run();
        expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
        const chats = record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED');
        expect(chats.map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).seat)).toEqual(
          chatOrder,
        );
        expect(seen).toEqual(readers);
        const attempts = callsOf(deps.gameId).map(({ seat, seq }) => [seat, seq]);
        expect(attempts).toEqual(
          waitingSeat === 4
            ? [
                [4, 1],
                [8, 4],
                [4, 6],
              ]
            : [
                [4, 1],
                [8, 3],
                [4, 6],
                [8, 6],
              ],
        );
        expect(record.events.filter((e) => e.type === 'AI_THOUGHT')).toHaveLength(2);
        expect(record.events.some((e) => e.type === 'DEGRADED' || e.type === 'REJECTED')).toBe(
          false,
        );
      },
    );
  },
);

describe('C-456 · 收尾或重入时补读本夜玩家的改口', () => {
  it('8 号最终决定尚未返回，玩家改刀并准备，两名队友都读到新消息后才结束讨论', async () => {
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
    const seen: { seat: number; seq: number }[] = [];
    const stale = '八号仍按旧目标准备';
    const agent = modelAgent(deps.gameId, ({ ctx, seq, instruction }) => {
      const { seat } = ctx.self;
      const changed = ctx.privateEvents.some(
        (e) =>
          e.type === 'WOLF_CHAT_POSTED' &&
          (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text === '改刀六',
      );
      if (changed) seen.push({ seat, seq });
      if (instruction !== undefined)
        return { action: 'ready', reason: seat === 8 && !changed ? stale : '确认当前讨论' };
      return { action: 'chat', speech: '刀五', reason: '五号有威胁' };
    });
    let sent = false;
    let reads = 0;
    const { record } = await runGame({
      ...deps,
      phaseTimers: DEFAULT_PHASE_TIMERS,
      wolfAiReady: 'model',
      async decide(input) {
        const work = agent(input);
        if (input.seat === 8 && input.instruction !== undefined && !sent) {
          vi.setSystemTime(start + 30_500);
          await submitPlayer(deps, '改刀六');
          vi.setSystemTime(start + 31_500);
          await submitPlayer(deps);
          sent = true;
          vi.setSystemTime(start + 32_000);
        }
        return work;
      },
      input: {
        async read() {
          reads++;
          if (reads === 1) {
            vi.setSystemTime(start + 15_000);
            return { kind: 'speak', text: '先刀五' };
          }
          if (reads === 2) vi.setSystemTime(start + 30_000);
          if (reads > 4) throw new Error('玩家已经准备，讨论仍未结束');
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
    });
    expect(sent).toBe(true);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    const { events } = record;
    const chats = events.filter((e) => e.type === 'WOLF_CHAT_POSTED');
    expect(chats).toMatchObject([
      { payload: { seat: 4, text: '刀五' } },
      { payload: { seat: 8, text: '刀五' } },
      { ts: start + 15_000, payload: { seat: 1, text: '先刀五' } },
      { ts: start + 30_500, payload: { seat: 1, text: '改刀六' } },
    ]);
    const changed = chats.at(-1);
    const transition = events.find((e) => e.type === 'PHASE_CHANGED');
    if (!changed || !transition) throw new Error('缺少改刀消息或转场');
    expect(seen.map(({ seat }) => seat).sort()).toEqual([4, 8]);
    for (const { seq } of seen) {
      expect(seq).toBeGreaterThanOrEqual(changed.seq);
      expect(seq).toBeLessThan(transition.seq);
    }
    const keys = callsOf(record.gameId).map(({ seq, seat }) => [seq, seat].join('/'));
    expect(new Set(keys).size).toBe(keys.length);
    const ready = events.filter((e) => e.type === 'WOLF_READY_MARKED');
    expect(ready.map((e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat).sort()).toEqual([
      1, 4, 8,
    ]);
    expect(ready).toContainEqual(
      expect.objectContaining({ ts: start + 31_500, payload: { seat: 1 } }),
    );
    expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
    const reasons = events
      .filter((e) => e.type === 'AI_THOUGHT')
      .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).reason);
    expect(reasons).not.toContain(stale);
  });

  it('恢复前两名队友都已开场，随后落盘的玩家消息仍触发各一次跟聊', async () => {
    const { deps, start, play } = await table('NIGHT_WOLF_CHAT', 1);
    for (const seat of [4, 8] as const)
      await play({ type: 'WOLF_CHAT', seat, text: '刀五', ts: start });
    await play({ type: 'WOLF_CHAT', seat: 1, text: '我想刀六', ts: start });
    const readers: number[] = [];
    const decide = modelAgent(deps.gameId, ({ ctx }) => {
      if (
        ctx.privateEvents.some(
          (e) =>
            e.type === 'WOLF_CHAT_POSTED' &&
            (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text === '我想刀六',
        )
      )
        readers.push(ctx.self.seat);
      return { action: 'chat', speech: '刀五', reason: '考虑过改刀后维持原判' };
    });
    const { record } = await runGame({
      ...deps,
      decide,
      wolfAiReady: 'model',
      wolfChatMs: 10_000,
      input: {
        async read() {
          if (Date.now() >= start + 10_000) throw new Error('到期仍然等待');
          vi.setSystemTime(start + 10_000);
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
    });
    expect(readers).toEqual([4, 8]);
    expect(callsOf(record.gameId)).toHaveLength(2);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toHaveLength(3);
    expect(record.events.filter((e) => e.type === 'AI_THOUGHT')).toEqual([]);
    expect(record.events.at(-1)).toMatchObject({
      type: 'PHASE_CHANGED',
      ts: start + 10_000,
      payload: { to: 'NIGHT_WOLVES' },
    });
  });
});
