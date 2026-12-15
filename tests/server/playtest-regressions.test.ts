import { describe, expect, it } from 'vitest';

import type { InputChannel, PlayerInput } from '@shared/channels';
import { createLlmAgent, scriptedAgent } from '@server/ai/agent';
import { runGame } from '@server/orchestrator';
import { loadPhaseTimers } from '@server/config/phase-timers';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { buildTruth } from '@server/view/truth';

/** 2026-12-15 实际试玩暴露的「服务端已收票、轮询先看到状态变化」时序。 */
describe('CR-020 · 玩家动作已被接受时，循环不得把它当成无动作退出', () => {
  it('白天投票先经由路由落盘后，仍继续计票并进入下一阶段', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 1,
      playerSeat: 1,
    });
    const playerSeat = record.playerSeat;
    let captured = false;

    const input: InputChannel = {
      async read(): Promise<PlayerInput> {
        const latest = await registry.getGame(record.gameId);
        if (latest === undefined) return { kind: 'skip' };
        const state = registry.stateOf(latest);
        if (state.phase === 'DAY_VOTE' && !captured) {
          captured = true;
          const target = state.seats.find((seat) => seat.alive && seat.seat !== playerSeat)?.seat;
          if (target === undefined) throw new Error('没有可投目标');
          const submitted = await registry.submit(
            session,
            latest,
            { type: 'VOTE', ts: Date.now(), seat: playerSeat, target } as never,
            state.seq,
          );
          expect(submitted.ok).toBe(true);
          // 路由写入之后，轮询先看到状态变化。这会把等待中的 input.read 留在原地。
          return new Promise<PlayerInput>(() => {});
        }
        return { kind: 'skip' };
      },
      close() {},
    };

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input,
      output: { emit() {}, async flush() {} },
      decide: scriptedAgent,
      phaseTimers: loadPhaseTimers({}),
      wolfChatMs: 20,
      wolfVoteMs: 50,
      wolfReadyMs: 0,
      maxSteps: 2000,
    });

    expect(captured).toBe(true);
    expect(result.record.events.some((event) => event.type === 'VOTE_REVEALED')).toBe(true);
    expect(registry.stateOf(result.record).phase).toBe('FINISHED');
  }, 20_000);

  it('玩家自曝后仍由同一个循环推进下一夜，直到终局', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });
    if (registry.stateOf(record).seats.find((seat) => seat.seat === 1)?.role !== 'wolf') {
      throw new Error('夹具需要玩家是狼人');
    }
    let exposed = false;

    const input: InputChannel = {
      async read(): Promise<PlayerInput> {
        const latest = await registry.getGame(record.gameId);
        if (latest === undefined) return { kind: 'skip' };
        const state = registry.stateOf(latest);
        if (!exposed && state.phase === 'DAY_SPEECH') {
          exposed = true;
          const submitted = await registry.submit(
            session,
            latest,
            { type: 'SELF_EXPOSE', ts: Date.now(), seat: 1 } as never,
            state.seq,
          );
          expect(submitted.ok).toBe(true);
          return new Promise<PlayerInput>(() => {});
        }
        return { kind: 'skip' };
      },
      close() {},
    };

    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input,
      output: { emit() {}, async flush() {} },
      decide: scriptedAgent,
      phaseTimers: loadPhaseTimers({}),
      wolfChatMs: 20,
      wolfVoteMs: 50,
      wolfReadyMs: 0,
      maxSteps: 2000,
    });

    expect(exposed).toBe(true);
    expect(result.record.events.some((event) => event.type === 'SELF_EXPOSE')).toBe(true);
    expect(registry.stateOf(result.record).phase).toBe('FINISHED');
  }, 20_000);
});

describe('CR-020 · 限时阶段到点必须结算', () => {
  it('白天投票的 AI 决策永不返回时，到截止点仍用合法默认票结算', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 1,
      playerSeat: 1,
    });
    let hung = 0;
    let firstVote = true;

    const running = runGame({
      registry,
      session,
      gameId: record.gameId,
      input: {
        async read() {
          return { kind: 'skip' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: async (input) => {
        if (input.phase === 'DAY_VOTE' && firstVote) {
          firstVote = false;
          hung += 1;
          return new Promise<never>(() => {});
        }
        return scriptedAgent(input);
      },
      phaseTimers: { ...loadPhaseTimers({}), dayVoteMs: 40 },
      wolfChatMs: 20,
      wolfVoteMs: 50,
      wolfReadyMs: 0,
      maxSteps: 2000,
    });

    const result = await Promise.race([
      running,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000)),
    ]);

    expect(hung).toBe(1);
    expect(result).not.toBeNull();
    if (result === null) return;
    expect(result.record.events.some((event) => event.type === 'VOTE_REVEALED')).toBe(true);
    expect(result.record.status).toBe('finished');
    const truth = buildTruth(registry.stateOf(result.record), result.record.events);
    expect((truth.degraded ?? []).length).toBeGreaterThan(0);
  }, 10_000);
});

describe('CR-020 · 狼队投票不得把模型错误悄悄换成脚本的另一个目标', () => {
  it('模型两次交出该阶段非法的 vote 后，只标记降级，不替它选一个目标', async () => {
    const previous = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = 'test-key-for-decide-stub';
    try {
      let calls = 0;
      const agent = createLlmAgent({
        gameId: 'g',
        seq: () => 1,
        mode: 'slaughter-side',
        decideFn: (async () => {
          calls += 1;
          return {
            decision: { action: 'vote', target: 8, reason: '跟着队友投' },
            meta: {},
          } as never;
        }) as never,
      });
      const out = await agent({
        seat: 3,
        phase: 'NIGHT_WOLVES',
        ctx: {
          self: { seat: 3, role: 'wolf', alive: true, personaId: null },
          phase: 'NIGHT',
          day: 1,
          aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
          deadSeats: [],
          publicEvents: [],
          privateEvents: [],
          knowledge: {
            teammates: [6, 8],
            checks: [],
            potions: { heal: 'used', poison: 'used' },
            canShoot: false,
            knownKillTarget: null,
          },
          legalTargets: [4, 5, 'abstain'],
          pending: 'wolf-vote',
        } as never,
      });

      expect(calls).toBe(2);
      expect(out.degraded).toBe(true);
      expect(out.action).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = previous;
    }
  });
});
