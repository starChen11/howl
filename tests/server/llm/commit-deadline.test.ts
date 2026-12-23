import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { GameLoop } from '@server/game-loop';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

/** 在决策返回且完成重读之后、下一次提交取时把时钟推到截止点。 */
function armCommitCross(registry: GameRegistry, deadline: number, cross: boolean) {
  const getGame = registry.getGame.bind(registry);
  let ready = false;
  let armed = false;
  let crossed = false;
  vi.spyOn(registry, 'getGame').mockImplementation(async (...args) => {
    const current = await getGame(...args);
    if (armed) ready = true;
    return current;
  });
  return {
    arm() {
      armed = true;
    },
    wasCrossed: () => crossed,
    now(active = true) {
      if (active && cross && ready && !crossed) {
        crossed = true;
        vi.setSystemTime(deadline);
      }
      return Date.now();
    },
  };
}

describe('RFC-006 · 非狼聊决策在提交取时跨过截止点时改用超时默认值', () => {
  it.each([
    ['NIGHT_SEER', '连续', '模型截止', 120_000, 4_000, true],
    ['NIGHT_SEER', '连续', '阶段截止', 1_000, 1_000, true],
    ['NIGHT_SEER', '同局重入', '模型截止', 120_000, 4_000, true],
    ['NIGHT_SEER', '同局重入', '阶段截止', 1_000, 1_000, true],
    ['NIGHT_SEER', '连续', '截止前 1 毫秒', 1_000, 1_000, false],
    ['NIGHT_SEER', '同局重入', '截止前 1 毫秒', 120_000, 4_000, false],
    ['DAY_SHERIFF_SPEECH', '连续', '模型截止', 120_000, 4_000, true],
    ['DAY_SHERIFF_SPEECH', '连续', '阶段截止', 1_000, 1_000, true],
    ['DAY_SHERIFF_SPEECH', '同局重入', '模型截止', 120_000, 4_000, true],
    ['DAY_SHERIFF_SPEECH', '同局重入', '阶段截止', 1_000, 1_000, true],
    ['DAY_SHERIFF_SPEECH', '连续', '截止前 1 毫秒', 1_000, 1_000, false],
    ['DAY_SHERIFF_SPEECH', '同局重入', '截止前 1 毫秒', 120_000, 4_000, false],
  ] as const)('%s · %s · %s', async (phase, mode, _label, phaseMs, cutoffMs, cross) => {
    const { deps, state, start } = await table(phase, 1, { skipFirstSpeech: false });
    const deadline = start + cutoffMs;
    const timers =
      phase === 'NIGHT_SEER'
        ? { ...DEFAULT_PHASE_TIMERS, seerMs: phaseMs }
        : { ...DEFAULT_PHASE_TIMERS, sheriffSpeechMs: phaseMs };
    const submit = deps.registry.submit.bind(deps.registry);
    const stop = new Error('单席提交前中断');
    let interrupted = false;
    if (mode === '同局重入') {
      vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
        if (!interrupted) {
          interrupted = true;
          throw stop;
        }
        return submit(...args);
      });
    }
    const hook = armCommitCross(deps.registry, deadline, cross);
    const makeRun = (armCross: boolean) => {
      const agent = modelAgent(deps.gameId, () => {
        if (mode === '连续') vi.setSystemTime(deadline - 1);
        return phase === 'NIGHT_SEER'
          ? { action: 'check', target: 9, reason: '查九号' }
          : { action: 'speak', speech: '请票三号', reason: '拉票依据' };
      });
      return runGame({
        ...deps,
        phaseTimers: timers,
        now: () => hook.now(armCross),
        async decide(input) {
          const out = await agent(input);
          if (armCross) hook.arm();
          return out;
        },
      });
    };

    if (mode === '同局重入') {
      await expect(makeRun(false)).rejects.toBe(stop);
      vi.stubEnv('LLM_TIMEOUT_MS', '30000');
      vi.setSystemTime(deadline - 1);
    }

    const { record } = await makeRun(true);
    expect(hook.wasCrossed()).toBe(cross);
    expect(callsOf(deps.gameId)).toHaveLength(1);
    const added = record.events.slice(state.seq);
    const expectedTs = cross ? deadline : deadline - 1;

    if (phase === 'NIGHT_SEER') {
      expect(added.filter((e) => e.type === 'SEER_CHECKED')).toMatchObject([
        { ts: expectedTs, payload: { target: cross ? 1 : 9 } },
      ]);
      expect(added.filter((e) => e.type === 'DEGRADED')).toMatchObject(
        cross ? [{ visibleTo: 'seer', ts: deadline, payload: { phase, reason: 'timeout' } }] : [],
      );
    } else {
      expect(added.filter((e) => e.type === 'SHERIFF_SPEECH')).toMatchObject([
        { ts: expectedTs, payload: { seat: 2, text: cross ? '我先过。' : '请票三号' } },
      ]);
      const finals = deps.output.emit.mock.calls.map(([c]) => c).filter((c) => c.final);
      expect(finals).toMatchObject([
        { seat: 2, text: cross ? '我先过。' : '请票三号', final: true },
      ]);
      expect(added.filter((e) => e.type === 'DEGRADED')).toMatchObject(
        cross
          ? [
              {
                visibleTo: 'public',
                ts: deadline,
                payload: { seat: 2, phase, reason: 'timeout', fallbackText: '我先过。' },
              },
            ]
          : [],
      );
    }
    expect(added.filter((e) => e.type === 'AI_THOUGHT')).toMatchObject(
      cross ? [] : [{ payload: { reason: phase === 'NIGHT_SEER' ? '查九号' : '拉票依据' } }],
    );
  });

  it.each([
    ['DAY_SHERIFF_SIGNUP', '模型截止', 'SHERIFF_SIGNUP', 120_000, 4_000, true],
    ['DAY_SHERIFF_SIGNUP', '阶段截止', 'SHERIFF_SIGNUP', 1_000, 1_000, true],
    ['DAY_SHERIFF_SIGNUP', '截止前 1 毫秒', 'SHERIFF_SIGNUP', 120_000, 4_000, false],
    ['DAY_SHERIFF_WITHDRAW', '模型截止', 'SHERIFF_WITHDRAWN', 120_000, 4_000, true],
    ['DAY_SHERIFF_WITHDRAW', '阶段截止', 'SHERIFF_WITHDRAWN', 1_000, 1_000, true],
    ['DAY_SHERIFF_WITHDRAW', '截止前 1 毫秒', 'SHERIFF_WITHDRAWN', 120_000, 4_000, false],
  ] as const)('%s 同时表态 · %s', async (phase, _label, eventType, phaseMs, cutoffMs, cross) => {
    const { deps, state, start } = await table(phase);
    const deadline = start + cutoffMs;
    const timers =
      phase === 'DAY_SHERIFF_SIGNUP'
        ? { ...DEFAULT_PHASE_TIMERS, sheriffSignupMs: phaseMs }
        : { ...DEFAULT_PHASE_TIMERS, sheriffWithdrawMs: phaseMs };
    const hook = armCommitCross(deps.registry, deadline, cross);
    const agent = modelAgent(deps.gameId, ({ ctx }) => {
      if (ctx.pending === 'sheriff-signup') {
        vi.setSystemTime(deadline - 1);
        return { action: 'signup', reason: '想拿警徽' };
      }
      if (ctx.pending === 'sheriff-withdraw') {
        vi.setSystemTime(deadline - 1);
        return { action: 'withdraw', reason: '先退水' };
      }
      if (ctx.pending === 'sheriff-vote') return { action: 'abstain', reason: '后续弃票' };
      return { action: 'speak', speech: '正常发言', reason: '后续阶段' };
    });

    const { record } = await runGame({
      ...deps,
      phaseTimers: timers,
      now: () => hook.now(),
      async decide(input) {
        const out = await agent(input);
        if (input.phase === phase) hook.arm();
        return out;
      },
    });

    expect(hook.wasCrossed()).toBe(cross);
    const added = record.events.slice(state.seq);
    const seat2 = added.find(
      (e) => e.type === eventType && (e.payload as { seat: number }).seat === 2,
    );
    expect(seat2).toMatchObject({
      ts: cross ? deadline : deadline - 1,
      payload:
        phase === 'DAY_SHERIFF_SIGNUP' ? { seat: 2, run: !cross } : { seat: 2, withdraw: !cross },
    });
    const seat2Faults = added.filter(
      (e) => e.type === 'DEGRADED' && (e.payload as GameEventMap['DEGRADED']).seat === 2,
    );
    expect(seat2Faults).toMatchObject(
      cross
        ? [{ visibleTo: 'public', ts: deadline, payload: { seat: 2, phase, reason: 'timeout' } }]
        : [],
    );
    const seat2Thoughts = added.filter(
      (e) => e.type === 'AI_THOUGHT' && (e.payload as GameEventMap['AI_THOUGHT']).seat === 2,
    );
    expect(seat2Thoughts).toHaveLength(cross ? 0 : 1);
  });

  it('引擎拒绝后改选在提交时跨过模型截止，改用代发短句且不写动机', async () => {
    const { deps, state, start } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const deadline = start + 4_000;
    const hook = armCommitCross(deps.registry, deadline, true);
    let requests = 0;
    const agent = modelAgent(deps.gameId, () => {
      requests += 1;
      if (requests === 1) return { action: 'expose', reason: '首次非法动作' };
      vi.setSystemTime(deadline - 1);
      return { action: 'speak', speech: '听三号', reason: '迟到改选理由' };
    });

    const { record } = await runGame({
      ...deps,
      now: () => hook.now(),
      async decide(input) {
        const out = await agent(input);
        if (input.engineRetry) hook.arm();
        return out;
      },
    });

    expect(hook.wasCrossed()).toBe(true);
    expect(requests).toBe(2);
    const added = record.events.slice(state.seq);
    expect(added.filter((e) => e.type === 'REJECTED')).toHaveLength(1);
    expect(added.filter((e) => e.type === 'SHERIFF_SPEECH')).toMatchObject([
      { ts: deadline, payload: { seat: 2, text: '我先过。' } },
    ]);
    expect(added.filter((e) => e.type === 'DEGRADED')).toMatchObject([
      {
        visibleTo: 'public',
        ts: deadline,
        payload: {
          seat: 2,
          phase: 'DAY_SHERIFF_SPEECH',
          reason: 'timeout',
          fallbackText: '我先过。',
        },
      },
    ]);
    expect(added.filter((e) => e.type === 'AI_THOUGHT')).toEqual([]);
  });

  it.each([
    ['写入时模型到期', 20_000, 4_000, true],
    ['写入时阶段到期', 2_000, 2_000, true],
    ['写入前 1 毫秒', 20_000, 4_000, false],
  ] as const)('NIGHT_WOLVES 同局重入 · %s', async (_label, phaseMs, cutoffMs, cross) => {
    vi.stubEnv('HOWL_WOLF_VOTE_MS', String(phaseMs));
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const getGame = registry.getGame.bind(registry);
    const submit = registry.submit.bind(registry);
    let interrupted = false;
    let resumedVotes = 0;
    let crossed = false;
    const deadline = Date.now() + cutoffMs;

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(registry, 'submit').mockImplementation(async (session, record, action, version) => {
      if (!interrupted && action.type === 'WOLF_VOTE') {
        interrupted = true;
        throw new Error('首票写入前中断');
      }
      return submit(session, record, action, version);
    });
    vi.spyOn(registry, 'getGame').mockImplementation(async (...args) => {
      const current = await getGame(...args);
      if (cross && resumedVotes === 3 && !crossed) {
        crossed = true;
        vi.setSystemTime(deadline);
      }
      return current;
    });

    const makeDecider = (gameId: string) => {
      const agent = modelAgent(gameId, ({ ctx }) =>
        ctx.pending === 'chat'
          ? { action: 'chat', speech: '先刀五', reason: '首夜意见' }
          : { action: 'kill', target: 5, reason: `狼票-${ctx.self.seat}` },
      );
      return async (input: Parameters<typeof agent>[0]) => {
        const out = await agent(input);
        if (interrupted && input.phase === 'NIGHT_WOLVES') resumedVotes += 1;
        return out;
      };
    };

    const loop = new GameLoop({ registry, channels, makeDecider, maxSteps: 3 });
    const app = buildApp({ store, bus, channels, loop, logger: false });
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/games',
        payload: { seed: 20_261_117, mode: 'slaughter-side', aiMode: 'model', playerSeat: 1 },
      });
      const { gameId } = created.json<{ gameId: string }>();
      const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] };

      await app.inject({ method: 'POST', url: `/api/games/${gameId}/play`, headers });
      await vi.advanceTimersByTimeAsync(0);
      vi.stubEnv('LLM_TIMEOUT_MS', '30000');
      vi.setSystemTime(deadline - 1);
      await app.inject({ method: 'POST', url: `/api/games/${gameId}/play`, headers });
      await vi.advanceTimersByTimeAsync(0);

      expect(crossed).toBe(cross);
      const record = await registry.getGame(gameId);
      if (!record) throw new Error('对局丢失');
      expect(registry.stateOf(record).phase).toBe('NIGHT_SEER');
      expect(callsOf(gameId).filter((c) => c.seq >= 11)).toHaveLength(3);
      const expectedTs = cross ? deadline : deadline - 1;
      expect(record.events.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject(
        [3, 8, 2].map((seat) => ({
          visibleTo: 'wolves',
          ts: expectedTs,
          payload: { seat, target: cross ? 'abstain' : 5, confirmed: true },
        })),
      );
      expect(record.events.filter((e) => e.type === 'WOLF_KILL_CHOSEN')).toMatchObject(
        cross ? [] : [{ payload: { target: 5 } }],
      );
      expect(record.events.filter((e) => e.type === 'DEGRADED')).toMatchObject(
        cross
          ? [3, 8, 2].map((seat) => ({
              visibleTo: 'wolves',
              ts: deadline,
              payload: { seat, phase: 'NIGHT_WOLVES', reason: 'timeout' },
            }))
          : [],
      );
      expect(
        record.events.filter(
          (e) =>
            e.type === 'AI_THOUGHT' &&
            (e.payload as GameEventMap['AI_THOUGHT']).phase === 'NIGHT_WOLVES',
        ),
      ).toHaveLength(cross ? 0 : 3);
    } finally {
      await app.close();
    }
  });

  it('NIGHT_WOLVES 同批一席因模型预算超时，其余按时答复的快席仍保留原选择与动机', async () => {
    const { deps, state, start } = await table('NIGHT_WOLVES', 2);
    const agent = modelAgent(deps.gameId, ({ ctx }) => ({
      action: 'kill',
      target: 5,
      reason: `快席-${ctx.self.seat}`,
    }));
    const running = runGame({
      ...deps,
      maxSteps: 3,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 20_000 },
      async decide(input) {
        if (input.seat === 4) await new Promise((resolve) => setTimeout(resolve, 4_000));
        return agent(input);
      },
    });
    await vi.advanceTimersByTimeAsync(4_000);
    const { record } = await running;
    const added = record.events.slice(state.seq);
    expect(added.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject([
      { ts: start + 4_000, payload: { seat: 4, target: 'abstain', confirmed: true } },
      { ts: start + 4_000, payload: { seat: 8, target: 5, confirmed: true } },
      { ts: start + 4_000, payload: { seat: 1, target: 5, confirmed: true } },
    ]);
    expect(added.filter((e) => e.type === 'WOLF_KILL_CHOSEN')).toMatchObject([
      { payload: { target: 5 } },
    ]);
    expect(added.filter((e) => e.type === 'DEGRADED')).toMatchObject([
      { visibleTo: 'wolves', payload: { seat: 4, phase: 'NIGHT_WOLVES' } },
    ]);
    expect(
      added
        .filter((e) => e.type === 'AI_THOUGHT')
        .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).seat)
        .sort(),
    ).toEqual([1, 8]);
  });
});
