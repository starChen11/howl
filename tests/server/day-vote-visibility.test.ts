import { describe, expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { defaultPendingForViewer, playerCanCastDayVote } from '@server/routes/games';
import { scriptedAgent } from '@server/ai/agent';
import { loadPhaseTimers } from '@server/config/phase-timers';
import { runGame } from '@server/orchestrator';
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
    expect(body.view.legalTargets).toContain('abstain');
    expect(body.view.legalTargets).toContain(1);
  }, 20_000);
});
