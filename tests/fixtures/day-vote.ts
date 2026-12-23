import { ApiClient } from '@client/api';
import { buildApp } from '@server/app';
import { scriptedAgent, type Decider } from '@server/ai/agent';
import { ChannelRegistry } from '@server/channels/session';
import { runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';

/** 3 号的普通票和 1 号狼的自曝都走实际对局、本人投影和 HTTP 路由。 */
export async function votingGame(
  playerSeat: 1 | 3,
  startPhase: 'DAY_VOTE' | 'DAY_SHERIFF_WITHDRAW' | 'NIGHT_WOLF_CHAT' = 'DAY_VOTE',
) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const initial = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: playerSeat === 1 ? 13 : 1,
    playerSeat,
  });
  const { gameId } = initial;
  async function state() {
    const record = await registry.getGame(gameId);
    if (record === undefined) throw new Error('测试对局丢失');
    return registry.stateOf(record);
  }
  const host = { registry, session, gameId, phaseTimers: DEFAULT_PHASE_TIMERS };
  async function advanceTo(phase: string, day: number, decide: Decider = scriptedAgent) {
    for (let i = 0; i < 120; i++) {
      const current = await state();
      if (current.phase === phase && current.day === day) return current;
      if (current.phase === 'FINISHED') break;
      await runGame({
        ...host,
        input: {
          async read() {
            return { kind: 'skip' };
          },
          close() {},
        },
        output: { emit() {}, async flush() {} },
        wolfChatMs: 20,
        wolfVoteMs: 50,
        wolfReadyMs: 0,
        wolfVoteDelayMs: 0,
        maxSteps: 1,
        decide,
      });
    }
    const last = await state();
    throw new Error('未到目标阶段，停在 ' + last.phase + ' 第 ' + last.day + ' 天');
  }
  await advanceTo(startPhase, 1);
  const channels = new ChannelRegistry(new StreamBus());
  const app = buildApp({ store, channels });
  const api = new ApiClient({
    fetchImpl: async (url, init) => {
      const response = await app.inject({
        method: init?.method === 'POST' ? 'POST' : 'GET',
        url: String(url),
        headers: {
          cookie: 'session=' + session.id,
          ...(init?.body ? { 'content-type': 'application/json' } : {}),
        },
        ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
      });
      return new Response(response.body || null, { status: response.statusCode });
    },
  });
  return { host, channels, api, app, state, advanceTo, gameId };
}
