import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedAgent } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { API_KEY_ENV } from '@server/llm/config';
import { DEGRADE_SENTENCES } from '@server/llm/degrade';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table, type Input } from './orchestrator-decision-table';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

describe.each([
  ['NIGHT_WOLVES', 'WOLF_VOTE_CAST', 4, 'NIGHT_SEER', 7],
  ['DAY_SHERIFF_SIGNUP', 'SHERIFF_SIGNUP', 2, 'DAY_SHERIFF_SPEECH', 2],
] as const)('C-448 · %s 并行决策', (phase, actionType, slowSeat, next, nextSeat) => {
  it.each([0, 6_000, 16_000, 22_000])('首位慢 %i 毫秒，下一轮从实际转场计时', async (delay) => {
    const wolves = phase === 'NIGHT_WOLVES';
    const { deps, start, play } = await table(phase, wolves ? 2 : 1);
    if (!wolves) await play({ type: 'SHERIFF_SIGNUP', seat: 1, run: false, ts: start });
    // 重入旧相位时已过去 2500 毫秒。最后一席立即返回，先手最多只能等 17500 毫秒。
    await vi.advanceTimersByTimeAsync(2_500);
    const batch: Input[] = [];
    const following: Input[] = [];
    const running = runGame({
      ...deps,
      maxSteps: wolves ? 4 : 1,
      phaseTimers: {
        ...DEFAULT_PHASE_TIMERS,
        wolfVoteMs: 20_000,
        sheriffSignupMs: 20_000,
        seerMs: 10_000,
        sheriffSpeechMs: 10_000,
      },
      async decide(input) {
        if (input.phase !== phase) {
          following.push(input);
          return scriptedAgent(input);
        }
        batch.push(input);
        const seat = input.ctx.self.seat;
        if (seat === slowSeat && delay) await new Promise((resolve) => setTimeout(resolve, delay));
        const ts = Date.now();
        return wolves
          ? { action: { type: 'WOLF_VOTE', ts, seat, target: 2 } }
          : { action: { type: 'SHERIFF_SIGNUP', ts, seat, run: seat === 2 || seat === 3 } };
      },
    });
    await vi.advanceTimersByTimeAsync(25_000);
    const { record } = await running;
    const expired = delay > 17_500;
    const transitionAt = start + Math.min(delay + 2_500, 20_000);
    expect(batch).toHaveLength(wolves ? 3 : 8);
    for (const input of batch) {
      expect(input.decisionWindow).toMatchObject({
        startedAt: start + 2_500,
        deadlineAt: start + 20_000,
      });
    }
    const submissions = record.events.filter(
      (event) =>
        event.type === actionType && (wolves || (event.payload as { seat: number }).seat !== 1),
    );
    const slowChoice = submissions.find(
      (event) => (event.payload as { seat: number }).seat === slowSeat,
    );
    expect(slowChoice?.payload).toMatchObject(
      wolves ? { target: expired ? 'abstain' : 2, confirmed: true } : { run: !expired },
    );
    expect.soft(submissions.map((event) => event.ts)).toEqual(batch.map(() => transitionAt));
    const transition = record.events.find(
      (event) => event.type === 'PHASE_CHANGED' && (event.payload as { to: string }).to === next,
    );
    expect.soft(transition?.ts).toBe(transitionAt);
    expect.soft(following).toHaveLength(1);
    // 慢席上警超时后默认不上警，接手发言的应是另一位候选人。
    expect.soft(following[0]?.seat).toBe(!wolves && expired ? 3 : nextSeat);
    expect.soft(following[0]?.phase).toBe(next);
    expect.soft(following[0]?.decisionWindow).toMatchObject({
      startedAt: transitionAt,
      deadlineAt: transitionAt + 10_000,
    });
    const faults = record.events.filter((event) => event.type === 'DEGRADED');
    expect(faults).toHaveLength(expired ? 1 : 0);
    if (expired)
      expect(faults[0]?.payload).toMatchObject({ seat: slowSeat, phase, reason: 'timeout' });
  });
});

describe('C-449 · 真实模型契约和引擎连续拒绝', () => {
  it.each(['DAY_SHERIFF_SIGNUP', 'DAY_SHERIFF_SPEECH'] as const)(
    '非狼在 %s 连续两次自曝后仅补位一次，下一席继续',
    async (phase) => {
      vi.stubEnv(API_KEY_ENV, 'local-test');
      const { deps, state } = await table(phase, 1, { skipFirstSpeech: false });
      const speech = phase === 'DAY_SHERIFF_SPEECH';
      expect(state.seats.find((seat) => seat.seat === 2)?.role).not.toBe('wolf');
      const seq = state.seq;
      const reason = '拒绝的判断不可用于补位';
      const agent = modelAgent(deps.gameId, () => ({ action: 'expose', reason }));
      const calls: Input[] = [];
      const { record } = await runGame({
        ...deps,
        maxSteps: 2,
        async decide(input) {
          if (input.phase !== phase || input.seat !== 2) return scriptedAgent(input);
          calls.push(input);
          return agent(input);
        },
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]?.decisionWindow).toBe(calls[0]?.decisionWindow);
      expect(calls[1]?.engineRetry).toBe(true);
      expect(calls[1]?.feedback).toContain('NOT_A_WOLF');
      expect(
        callsOf(deps.gameId).map((call) => [call.seq, call.selection, call.attempt, call.ok]),
      ).toEqual([
        [seq, 1, 1, true],
        [seq, 2, 1, true],
      ]);
      const events = record.events.filter((event) => event.seq > seq);
      expect(JSON.stringify(events.map((event) => event.payload))).not.toContain(reason);
      const rejected = events.filter((event) => event.type === 'REJECTED');
      expect(rejected).toHaveLength(2);
      for (const event of rejected)
        expect(event.payload).toMatchObject({ actionType: 'SELF_EXPOSE', code: 'NOT_A_WOLF' });
      expect(
        events.some((event) => event.type === 'SELF_EXPOSE' || event.type === 'AI_THOUGHT'),
      ).toBe(false);
      const faults = events.filter((event) => event.type === 'DEGRADED');
      expect(faults).toHaveLength(1);
      expect(faults[0]?.payload).toMatchObject({ phase, seat: 2 });
      const actions = events.filter(
        (event) =>
          event.type === (speech ? 'SHERIFF_SPEECH' : 'SHERIFF_SIGNUP') &&
          (event.payload as { seat: number }).seat === 2,
      );
      expect(actions).toHaveLength(1);
      if (speech) {
        const text = (actions[0]?.payload as { text: string }).text;
        expect(DEGRADE_SENTENCES).toContain(text);
        expect(text.length).toBeLessThanOrEqual(10);
        expect(faults[0]?.payload).toMatchObject({ fallbackText: text });
      } else {
        expect(actions[0]?.payload).toEqual({ seat: 2, run: false });
        expect(faults[0]?.payload).not.toHaveProperty('fallbackText');
      }
      expect(events).toContainEqual(
        expect.objectContaining({
          type: speech ? 'SHERIFF_SPEECH' : 'SHERIFF_SIGNUP',
          payload: expect.objectContaining({ seat: 3 }),
        }),
      );
      expect(deps.registry.stateOf(record).phase).not.toBe(phase);
    },
  );
});
