import { expect, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { createLlmAgent } from '@server/ai/agent';
import { decide, type DecideInput } from '@server/llm/client';
import type { Decision } from '@server/llm/schema';
import type { OrchestratorDeps } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

export type Input = Parameters<OrchestratorDeps['decide']>[0];
type Phase =
  | 'NIGHT_WOLF_CHAT'
  | 'NIGHT_WOLVES'
  | 'NIGHT_SEER'
  | 'DAY_SHERIFF_SIGNUP'
  | 'DAY_SHERIFF_SPEECH'
  | 'DAY_SHERIFF_WITHDRAW';

/** 真实提交到目标相位。种子 3 的 1 号是狼，2 号不是狼。警上默认从 2 号过麦后起算。 */
export async function table(
  phase: Phase,
  playerSeat: 1 | 2 = 1,
  options: { skipFirstSpeech?: boolean } = {},
) {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  let game = await registry.createGame(session, { seed: 3, mode: 'slaughter-side', playerSeat });
  const state = () => registry.stateOf(game);
  async function play(action: Action) {
    const result = await registry.submit(session, game, action, state().seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    game = result.record;
  }
  const wolves = state().seats.filter((seat) => seat.role === 'wolf');
  if (phase !== 'NIGHT_WOLF_CHAT') {
    for (const { seat } of wolves) await play({ type: 'WOLF_READY', ts: Date.now(), seat });
  }
  if (state().phase !== phase) {
    for (const { seat } of wolves)
      await play({ type: 'WOLF_VOTE', ts: Date.now(), seat, target: 'abstain' });
  }
  if (state().phase !== phase) {
    const seer = state().seats.find(({ role }) => role === 'seer');
    const witch = state().seats.find(({ role }) => role === 'witch');
    if (!seer || !witch) throw new Error('缺少神职');
    await play({ type: 'SEER_CHECK', ts: Date.now(), seat: seer.seat, target: 1 });
    await play({ type: 'WITCH_ACT', ts: Date.now(), seat: witch.seat, potion: 'none' });
  }
  if (phase === 'DAY_SHERIFF_SPEECH' || phase === 'DAY_SHERIFF_WITHDRAW') {
    for (const { seat } of state().seats) {
      await play({ type: 'SHERIFF_SIGNUP', ts: Date.now(), seat, run: seat === 2 || seat === 3 });
    }
    if (phase === 'DAY_SHERIFF_WITHDRAW' || options.skipFirstSpeech !== false) {
      await vi.advanceTimersByTimeAsync(22_000);
      await play({ type: 'SPEECH_SKIP', ts: Date.now(), seat: 2 });
    }
    if (phase === 'DAY_SHERIFF_WITHDRAW')
      await play({ type: 'SPEECH_SKIP', ts: Date.now(), seat: 3 });
  }
  expect(state().phase).toBe(phase);
  const deps = {
    registry,
    session,
    gameId: game.gameId,
    maxSteps: 1,
    input: {
      async read() {
        return { kind: 'skip' as const };
      },
      close() {},
    },
    output: { emit: vi.fn(), async flush() {} },
  };
  return { deps, state: state(), start: Date.now(), play };
}

/** 通过 SDK 的普通和流式响应入口校验决策。只在 fetch 层提供本地响应。 */
export function modelAgent(gameId: string, answer: (input: DecideInput) => Decision) {
  return createLlmAgent({
    gameId,
    mode: 'slaughter-side',
    decideFn: (config, input) =>
      decide(
        {
          ...config,
          async fetchImpl() {
            const message = {
              content: JSON.stringify(answer(input)),
              reasoning_content: '不应采用的隐藏信息',
            };
            if (!input.onDelta) return Response.json({ choices: [{ message }] });
            const event = JSON.stringify({ choices: [{ delta: message }] });
            return new Response(`data: ${event}\n\ndata: [DONE]\n\n`, {
              headers: { 'Content-Type': 'text/event-stream' },
            });
          },
        },
        input,
      ),
  });
}
