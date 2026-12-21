import { describe, expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { defaultPendingForViewer, playerCanCastDayVote } from '@server/routes/games';
import { scriptedAgent } from '@server/ai/agent';
import { loadPhaseTimers } from '@server/config/phase-timers';
import { nextActor, runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import type { AgentDecision } from '@server/ai/agent';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';

describe('RFC-026 · 白天投票候选不依赖 nextActor', () => {
  it('存活未投票的 3/7 号在轮到自己之前就有投票权', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    state.seats = state.seats.map((seat) => ({ ...seat, isPlayer: seat.seat === 3 }));

    expect(state.phase).toBe('DAY_VOTE');
    expect(playerCanCastDayVote(state, 3)).toBe(true);
    expect(playerCanCastDayVote(state, 7)).toBe(true);
    expect(defaultPendingForViewer(state, 3, 1)).toBe('vote');
    state.votes = [{ seat: 3, target: 'abstain' }];
    expect(playerCanCastDayVote(state, 3)).toBe(false);
    expect(defaultPendingForViewer(state, 3, 1)).toBeNull();
    const dead = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', { deadSeats: [7] });
    expect(playerCanCastDayVote(dead, 7)).toBe(false);
    expect(defaultPendingForViewer(dead, 7, 1)).toBeNull();
    state.phase = 'DAY_SPEECH';
    expect(playerCanCastDayVote(state, 7)).toBe(false);
    expect(defaultPendingForViewer(state, 7, 1)).toBeNull();
  });

  it('GET 路由在 nextActor 尚未轮到玩家 3 号时，就返回 vote pending 与候选', async () => {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 1,
      playerSeat: 3,
    });
    let reached!: () => void;
    const hit = new Promise<void>((resolve) => {
      reached = resolve;
    });
    void runGame({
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
      decide: async (input): Promise<AgentDecision> => {
        if (input.phase === 'DAY_VOTE') {
          reached();
          return new Promise<AgentDecision>(() => {});
        }
        return scriptedAgent(input);
      },
      phaseTimers: loadPhaseTimers({}),
      wolfChatMs: 20,
      wolfVoteMs: 50,
      wolfReadyMs: 0,
      maxSteps: 2000,
    });
    await hit;

    const latest = await registry.getGame(record.gameId);
    if (latest === undefined) throw new Error('对局意外丢失');
    const state = registry.stateOf(latest);
    expect(nextActor(state)).toBe(1);
    expect(state.votes ?? []).toHaveLength(0);
    const app = buildApp({ store });
    const response = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      view: { pending: string | null; legalTargets: (number | 'abstain')[] };
    }>();
    expect(body.view.pending).toBe('vote');
    const eligible = state.seats.filter((seat) => seat.alive && seat.seat !== 3);
    expect(body.view.legalTargets).toEqual([...eligible.map((seat) => seat.seat), 'abstain']);
    await app.close();
  }, 20_000);

  it('7 号在其他席位之前取得重投的完整候选，不能弃权，投完后没有第二张票', async () => {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    const game = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 1,
      playerSeat: 7,
    });
    const { gameId } = game;
    const { seq, phase } = registry.stateOf(game);
    const base = { gameId, ts: 0, visibleTo: 'public' as const };
    const round = await registry.appendEvents(game, [
      { ...base, seq: seq + 1, type: 'PHASE_CHANGED', payload: { from: phase, to: 'DAY_VOTE' } },
      {
        ...base,
        seq: seq + 2,
        type: 'VOTE_REVEALED',
        payload: {
          votes: [
            { seat: 1, target: 2 },
            { seat: 7, target: 4 },
          ],
        },
      },
      {
        ...base,
        seq: seq + 3,
        type: 'PHASE_CHANGED',
        payload: { from: 'DAY_VOTE', to: 'DAY_PK_SPEECH' },
      },
      {
        ...base,
        seq: seq + 4,
        type: 'PHASE_CHANGED',
        payload: { from: 'DAY_PK_SPEECH', to: 'DAY_VOTE_RUNOFF' },
      },
    ]);
    expect(nextActor(registry.stateOf(round))).toBe(1);
    const app = buildApp({ store });
    const url = `/api/games/${gameId}`;
    const headers = { cookie: `session=${session.id}` };
    try {
      const before = await app.inject({ method: 'GET', url, headers });
      expect(before.statusCode).toBe(200);
      expect(before.json()).toMatchObject({
        view: { pending: 'vote', phase: 'DAY_VOTE_RUNOFF', legalTargets: [2, 4] },
      });
      const cast = await app.inject({
        method: 'POST',
        url: `${url}/actions`,
        headers,
        payload: { action: { type: 'VOTE', seat: 7, target: 4, ts: 10 }, expectedVersion: seq + 4 },
      });
      expect(cast.statusCode).toBe(200);
      const after = await app.inject({ method: 'GET', url, headers });
      expect(after.json()).toMatchObject({
        view: {
          pending: null,
          privateEvents: expect.arrayContaining([
            expect.objectContaining({ type: 'VOTE_CAST', payload: { seat: 7, target: 4 } }),
          ]),
        },
      });
    } finally {
      await app.close();
    }
  });
});
