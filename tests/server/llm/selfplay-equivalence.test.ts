import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import type { Phase } from '@shared/domain';
import { createLlmAgent, scriptedAgent, type Decider } from '@server/ai/agent';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { runSelfplay } from '@server/selfplay/runner';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetUsage();
});

const phases = [
  'NIGHT_WOLVES',
  'NIGHT_WOLF_RUNOFF',
  'NIGHT_SEER',
  'NIGHT_WITCH',
  'NIGHT_HUNTER_SHOOT',
  'DAY_HUNTER_SHOOT',
  'DAY_SHERIFF_SIGNUP',
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_WITHDRAW',
  'DAY_SHERIFF_VOTE',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_RUNOFF',
  'DAY_BADGE_TRANSFER',
  'DAY_SHERIFF_ORDER',
  'DAY_SHERIFF_FINAL_SPEECH',
  'DAY_LAST_WORDS',
  'DAY_SPEECH',
  'DAY_PK_SPEECH',
  'DAY_VOTE',
  'DAY_VOTE_RUNOFF',
] as const satisfies readonly Phase[];

/** 同一副牌走到指定的首日决策。警长和放逐平票分别造局，避免警徽票改变权重。 */
function scenario(gameId: string, target: Phase): Decider {
  const model = createLlmAgent({ gameId, mode: 'slaughter-side' });
  const sheriffTie = target === 'DAY_SHERIFF_PK' || target === 'DAY_SHERIFF_RUNOFF';
  const voteTie = target === 'DAY_PK_SPEECH' || target === 'DAY_VOTE_RUNOFF';
  return async (input) => {
    if (input.ctx.day !== 1) return scriptedAgent(input);
    if (input.phase === target) return model(input);
    const seat = input.ctx.self.seat;
    const turn = { seat, ts: Date.now() };
    switch (input.phase) {
      case 'NIGHT_WOLVES': {
        const split = seat === 2 ? 6 : seat === 3 ? 7 : 9;
        const victim = target === 'NIGHT_HUNTER_SHOOT' ? 5 : 7;
        return {
          action: {
            type: 'WOLF_VOTE',
            ...turn,
            target: target === 'NIGHT_WOLF_RUNOFF' ? split : victim,
          },
        };
      }
      case 'NIGHT_WITCH':
        return { action: { type: 'WITCH_ACT', ...turn, potion: 'none' } };
      case 'DAY_SHERIFF_SIGNUP':
        return {
          action: { type: 'SHERIFF_SIGNUP', ...turn, run: !voteTie && (seat === 2 || seat === 3) },
        };
      case 'DAY_SHERIFF_WITHDRAW':
        return { action: { type: 'SHERIFF_WITHDRAW', ...turn, withdraw: false } };
      case 'DAY_SHERIFF_VOTE':
        return {
          action: { type: 'SHERIFF_VOTE', ...turn, target: sheriffTie && seat >= 7 ? 3 : 2 },
        };
      case 'DAY_VOTE': {
        const lynch = target === 'DAY_HUNTER_SHOOT' ? 5 : 2;
        const vote = voteTie
          ? seat === 2
            ? 3
            : seat === 3
              ? 2
              : 'abstain'
          : seat === lynch
            ? 3
            : lynch;
        return { action: { type: 'VOTE', ...turn, target: vote } };
      }
      default:
        return scriptedAgent(input);
    }
  };
}

it.each(phases)('C-460 · %s 模型失败，批量对局与普通对局采用相同补位', async (target) => {
  const seed = target === 'NIGHT_SEER' ? 42 : 20_261_117;
  const make = ({ gameId }: { gameId: string }) => scenario(gameId, target);
  const skip = () => ({ kind: 'skip' as const });
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(null, { status: 400 }));

  // 只比较目标阶段引擎确实接受的 AI 动作，重放分支由同一工厂选择。
  const accepted: Action[] = [];
  const submit = GameRegistry.prototype.submit;
  vi.spyOn(GameRegistry.prototype, 'submit').mockImplementation(async function (
    this: GameRegistry,
    ...args
  ) {
    const [, record, action] = args;
    const result = await submit.apply(this, args);
    if (
      result.ok &&
      'seat' in action &&
      action.seat !== record.playerSeat &&
      !result.events.some((e) => e.type === 'REJECTED')
    ) {
      const before = this.stateOf(record);
      if (before.day === 1 && before.phase === target) accepted.push({ ...action, ts: 0 });
    }
    return result;
  });
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const game = await registry.createGame(session, {
    mode: 'slaughter-side',
    aiMode: 'model',
    playerSeat: 1,
    seed,
  });
  await runGame({
    registry,
    session,
    gameId: game.gameId,
    wolfAiReady: 'model',
    maxSteps: 60,
    input: {
      async read() {
        return skip();
      },
      close() {},
    },
    output: { emit() {}, async flush() {} },
    decide: make(game),
  });
  const reference = accepted.splice(0);
  expect(reference.length).toBeGreaterThan(0);
  expect(requests).toHaveBeenCalledTimes(reference.length);
  requests.mockClear();
  await runSelfplay({
    games: 1,
    seed,
    maxSteps: 60,
    playerInput: skip,
    decide: make,
    rng: () => (target === 'DAY_SHERIFF_SIGNUP' || target === 'DAY_SHERIFF_WITHDRAW' ? 0.01 : 0.99),
  });
  expect(requests).toHaveBeenCalledTimes(reference.length);
  expect(accepted).toEqual(reference);
});
