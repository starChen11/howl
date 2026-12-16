import { describe, expect, it } from 'vitest';

import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { runGame } from '@server/orchestrator';
import { scriptedAgent } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';

/**
 * RFC-018 / RUL-14：狼队讨论是限时聊天室。
 *
 * 用极短时限验证：玩家一直不说话 → 讨论到点自动准备；投票到点自动弃权。
 */
describe('RUL-14 · 讨论与投票的时限', () => {
  async function runWithSilentPlayer() {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    expect(registry.stateOf(record).seats.find((seat) => seat.seat === 1)?.role).toBe('wolf');

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read(prompt) {
          await new Promise((resolve) => setTimeout(resolve, prompt.timeoutMs ?? 1));
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: scriptedAgent,
      wolfChatMs: 20,
      wolfReadyMs: 0,
      wolfVoteMs: 20,
      phaseTimers: {
        ...DEFAULT_PHASE_TIMERS,
        wolfChatMs: 20,
        wolfVoteMs: 20,
        seerMs: 20,
        witchMs: 20,
        hunterShootMs: 20,
        daySpeechMs: 20,
        pkSpeechMs: 20,
        dayVoteMs: 20,
        dayVoteRunoffMs: 20,
        sheriffSignupMs: 20,
        sheriffSpeechMs: 20,
        sheriffWithdrawMs: 20,
        sheriffVoteMs: 20,
        sheriffPkMs: 20,
        sheriffRunoffMs: 20,
        badgeTransferMs: 20,
        sheriffOrderMs: 20,
        sheriffFinalSpeechMs: 20,
      },
      maxSteps: 8,
    });

    return { registry, result };
  }

  it('讨论超时 → 未准备的玩家被代准备，相位推进', async () => {
    const { registry, result } = await runWithSilentPlayer();
    const ready = result.record.events.filter((event) => event.type === 'WOLF_READY_MARKED');

    expect(ready.some((event) => (event.payload as { seat: number }).seat === 1)).toBe(true);
    expect(registry.stateOf(result.record).phase).not.toBe('NIGHT_WOLF_CHAT');
  }, 20_000);

  it('投票超时 → 玩家那一票记为弃权', async () => {
    const { result } = await runWithSilentPlayer();
    const casts = result.record.events.filter((event) => event.type === 'WOLF_VOTE_CAST');

    expect(
      casts.some((event) => {
        const payload = event.payload as { seat: number; target: string };
        return payload.seat === 1 && payload.target === 'abstain';
      }),
    ).toBe(true);
  }, 20_000);
});

describe('RFC-018 AC-8 · AI 能看到玩家刚发的消息', () => {
  it('玩家发言后，AI 的投影里包含这条 WOLF_CHAT_POSTED', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    const seen: unknown[][] = [];
    let reads = 0;

    await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          reads += 1;
          return reads === 1 ? { kind: 'speak', text: '队友们，今晚刀 5 号' } : { kind: 'skip' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'NIGHT_WOLF_CHAT') {
          seen.push(input.ctx.privateEvents as never[]);
          return {
            action: {
              type: 'WOLF_CHAT',
              ts: 0,
              seat: input.seat as never,
              text: '收到',
            },
          };
        }
        return scriptedAgent(input);
      },
      wolfChatMs: 2_000,
      wolfReadyMs: 0,
      wolfVoteMs: 50,
      maxSteps: 6,
    });

    const sawPlayerMessage = seen.some((events) =>
      events.some(
        (event) =>
          (event as { type: string }).type === 'WOLF_CHAT_POSTED' &&
          (event as { payload: { seat: number; text: string } }).payload.seat === 1,
      ),
    );
    expect(sawPlayerMessage).toBe(true);
  }, 20_000);
});

describe('RFC-019 AC8 · 重复结论不刷屏（B4）', () => {
  it('固定 decide 返回同文：玩家发言触发重新思考后也不重复发同一句', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    const aiSeats = registry
      .stateOf(record)
      .seats.filter((seat) => seat.alive && seat.role === 'wolf' && seat.seat !== 1)
      .map((seat) => seat.seat);
    expect(aiSeats).toHaveLength(2);
    let reads = 0;

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          reads += 1;
          return reads === 1 ? { kind: 'speak', text: '玩家补充一句' } : { kind: 'skip' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'NIGHT_WOLF_CHAT') {
          return {
            action: {
              type: 'WOLF_CHAT',
              ts: 0,
              seat: input.seat as never,
              text: '统一口径：今晚刀 5 号',
            },
          };
        }
        return scriptedAgent(input);
      },
      wolfChatMs: 10_000,
      wolfReadyMs: 0,
      maxSteps: 5,
    });

    const chats = result.record.events
      .filter((event) => event.type === 'WOLF_CHAT_POSTED')
      .map((event) => event.payload as { seat: number; text: string });
    for (const seat of aiSeats) {
      const own = chats.filter((chat) => chat.seat === seat);
      // 开场那句之后，玩家发言引发的 reconsider 不能把同一句话再发一遍。
      expect(own.map((chat) => chat.text)).toEqual(['统一口径：今晚刀 5 号']);
    }
    expect(chats.filter((chat) => chat.seat === 1)).toHaveLength(1);
    expect(chats.filter((chat) => chat.seat !== 1)).toHaveLength(aiSeats.length);
  }, 20_000);

  it('固定 decide 每句不同：每 AI 每夜最多 3 条，开场计入且玩家发言不能绕过上限', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    const aiSeats = registry
      .stateOf(record)
      .seats.filter((seat) => seat.alive && seat.role === 'wolf' && seat.seat !== 1)
      .map((seat) => seat.seat);
    expect(aiSeats).toHaveLength(2);
    let reads = 0;
    const callsBySeat = new Map<number, number>();

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          reads += 1;
          // 连续多次玩家发言：每一句都会触发 reconsider；第 6 次开始准备，进入投票。
          return reads <= 5 ? { kind: 'speak', text: `玩家补充 ${reads}` } : { kind: 'skip' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'NIGHT_WOLF_CHAT') {
          const next = (callsBySeat.get(input.seat) ?? 0) + 1;
          callsBySeat.set(input.seat, next);
          return {
            action: {
              type: 'WOLF_CHAT',
              ts: 0,
              seat: input.seat as never,
              text: `座位 ${input.seat} 的第 ${next} 次补充`,
            },
          };
        }
        return scriptedAgent(input);
      },
      wolfChatMs: 10_000,
      wolfReadyMs: 0,
      maxSteps: 5,
    });

    const chats = result.record.events
      .filter((event) => event.type === 'WOLF_CHAT_POSTED')
      .map((event) => event.payload as { seat: number; text: string });
    for (const seat of aiSeats) {
      const own = chats.filter((chat) => chat.seat === seat);
      expect(own).toHaveLength(3);
      expect(new Set(own.map((chat) => chat.text)).size).toBe(3);
    }
    // 没有上限时反复的玩家发言会换来更多 AI 消息；上限被绕过时这里会大于 3。
    expect(chats.filter((chat) => chat.seat !== 1).length).toBe(aiSeats.length * 3);
  }, 20_000);
});

describe('RFC-018 B1 · 重投超时不能弃权', () => {
  it('玩家在重投里超时 → 自动投并列者，而不是弃权', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    let reads = 0;

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          reads += 1;
          return reads === 1 ? { kind: 'skip' } : { kind: 'timeout', text: '' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'NIGHT_WOLF_CHAT') {
          return {
            action: { type: 'WOLF_CHAT', ts: 0, seat: input.seat as never, text: '' },
          };
        }
        if (input.phase === 'NIGHT_WOLVES' || input.phase === 'NIGHT_WOLF_RUNOFF') {
          const targets = input.ctx.legalTargets
            .filter((candidate) => typeof candidate === 'number')
            .map((candidate) => Number(candidate));
          const target = targets[input.seat % targets.length];
          return target === undefined
            ? { action: undefined }
            : {
                action: {
                  type: 'WOLF_VOTE',
                  ts: 0,
                  seat: input.seat as never,
                  target: target as never,
                },
              };
        }
        return scriptedAgent(input);
      },
      wolfChatMs: 300,
      wolfReadyMs: 0,
      wolfVoteMs: 30,
      maxSteps: 8,
    });

    expect(registry.stateOf(result.record).phase).not.toBe('NIGHT_WOLF_RUNOFF');
    const casts = result.record.events
      .filter((event) => event.type === 'WOLF_VOTE_CAST')
      .map((event) => event.payload as { seat: number; target: string | number })
      .filter((payload) => payload.seat === 1);
    // 第一轮弃权、重投那一票必须是合法目标
    expect(casts.some((payload) => payload.target !== 'abstain')).toBe(true);
  }, 20_000);
});

describe('RUL-15 · 投票超时自动确认当前选择（P-TIMEOUT）', () => {
  it('等待开始后才写入未确认选择 → 超时自动确认，目标不被覆盖成弃权', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    const target = 2;
    let injected = false;

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          const latest = await registry.getGame(record.gameId);
          if (latest === undefined) throw new Error('对局在等待期间消失');
          const state = registry.stateOf(latest);
          if (state.phase === 'NIGHT_WOLVES' && !injected) {
            injected = true;
            const submitted = await registry.submit(
              session,
              latest,
              {
                type: 'WOLF_VOTE',
                ts: Date.now(),
                seat: 1,
                target,
                confirmed: false,
              } as never,
              state.seq,
            );
            expect(submitted.ok).toBe(true);
            return { kind: 'timeout', text: '' };
          }
          if (state.phase === 'NIGHT_WOLF_CHAT') return { kind: 'skip' };
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: scriptedAgent,
      wolfChatMs: 20,
      wolfReadyMs: 0,
      wolfVoteMs: 20,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 20, wolfVoteMs: 20 },
      maxSteps: 30,
    });

    expect(injected).toBe(true);
    const casts = result.record.events
      .filter((event) => event.type === 'WOLF_VOTE_CAST')
      .map(
        (event) => event.payload as { seat: number; target: string | number; confirmed: boolean },
      );
    expect(casts).toContainEqual({ seat: 1, target, confirmed: false });
    expect(casts.some((cast) => cast.seat === 1 && cast.target === 'abstain')).toBe(false);
    expect(
      result.record.events.some(
        (event) =>
          event.type === 'WOLF_VOTE_CONFIRMED' && (event.payload as { seat: number }).seat === 1,
      ),
    ).toBe(true);

    const revealed = result.record.events.find((event) => event.type === 'WOLF_VOTE_REVEALED');
    const finalVote = (
      revealed?.payload as {
        votes: { seat: number; target: string | number; confirmed: boolean }[];
      }
    ).votes.find((vote) => vote.seat === 1);
    expect(finalVote).toMatchObject({ target, confirmed: true });
  }, 20_000);

  it('重投等待中写入未确认选择 → 超时自动确认，不被第一个并列者覆盖', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    let injectedTarget: number | undefined;

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          const latest = await registry.getGame(record.gameId);
          if (latest === undefined) throw new Error('对局在等待期间消失');
          const state = registry.stateOf(latest);
          if (state.phase === 'NIGHT_WOLF_CHAT' || state.phase === 'NIGHT_WOLVES') {
            return { kind: 'skip' };
          }
          if (state.phase === 'NIGHT_WOLF_RUNOFF' && injectedTarget === undefined) {
            const tied = state.wolfRunoff ?? [];
            const target = tied[1];
            if (target === undefined) throw new Error('重投没有两个并列者');
            injectedTarget = target;
            const submitted = await registry.submit(
              session,
              latest,
              {
                type: 'WOLF_VOTE',
                ts: Date.now(),
                seat: 1,
                target,
                confirmed: false,
              } as never,
              state.seq,
            );
            expect(submitted.ok).toBe(true);
            return { kind: 'timeout', text: '' };
          }
          return { kind: 'timeout', text: '' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'NIGHT_WOLVES' || input.phase === 'NIGHT_WOLF_RUNOFF') {
          const candidates = input.ctx.legalTargets
            .filter((candidate) => typeof candidate === 'number')
            .map((candidate) => Number(candidate))
            .filter((candidate) => candidate !== input.seat)
            .filter((candidate) => !input.ctx.knowledge.teammates.includes(candidate as never));
          const target = candidates[input.seat === 4 ? 0 : 1] ?? candidates[0];
          return target === undefined
            ? { action: undefined }
            : {
                action: {
                  type: 'WOLF_VOTE',
                  ts: Date.now(),
                  seat: input.seat as never,
                  target: target as never,
                  confirmed: true,
                },
              };
        }
        return scriptedAgent(input);
      },
      wolfChatMs: 20,
      wolfReadyMs: 0,
      wolfVoteMs: 20,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfChatMs: 20, wolfVoteMs: 20 },
      maxSteps: 40,
    });

    expect(injectedTarget).toBeDefined();
    const reveals = result.record.events.filter((event) => event.type === 'WOLF_VOTE_REVEALED');
    expect(reveals).toHaveLength(2);
    const votes = (
      reveals[1]?.payload as {
        votes: { seat: number; target: string | number; confirmed: boolean }[];
      }
    ).votes;
    expect(votes.find((vote) => vote.seat === 1)).toMatchObject({
      target: injectedTarget,
      confirmed: true,
    });
    expect(
      result.record.events.some(
        (event) =>
          event.type === 'WOLF_VOTE_CONFIRMED' && (event.payload as { seat: number }).seat === 1,
      ),
    ).toBe(true);
  }, 20_000);
});
