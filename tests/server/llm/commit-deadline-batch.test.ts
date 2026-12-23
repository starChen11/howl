import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { createLlmAgent } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { decide } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { chatResponse } from './client-fixture';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.stubEnv('LLM_MAX_RETRIES', '0');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

describe('C-465 · 同批真实超时保留按时快席，快速故障与未拖延批次不绕过截止', () => {
  it.each([1, 5] as const)(
    'NIGHT_WOLVES 同批一席超时后提交阶段墙钟推进 %ims，按时快席仍保留原票与动机',
    async (driftMs) => {
      const { deps, state, start } = await table('NIGHT_WOLVES', 2);
      const submit = deps.registry.submit.bind(deps.registry);
      vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
        const res = await submit(...args);
        vi.setSystemTime(Date.now() + driftMs);
        return res;
      });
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
        { ts: start + 4_000 + driftMs, payload: { seat: 8, target: 5, confirmed: true } },
        { ts: start + 4_000 + driftMs * 2, payload: { seat: 1, target: 5, confirmed: true } },
      ]);
      expect(added.filter((e) => e.type === 'WOLF_KILL_CHOSEN')).toMatchObject([
        { payload: { target: 5 } },
      ]);
      expect(added.filter((e) => e.type === 'DEGRADED')).toMatchObject([
        { visibleTo: 'wolves', payload: { seat: 4, phase: 'NIGHT_WOLVES', reason: 'timeout' } },
      ]);
      expect(
        added
          .filter((e) => e.type === 'AI_THOUGHT')
          .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).seat)
          .sort(),
      ).toEqual([1, 8]);
    },
  );

  it.each([1, 5] as const)(
    'DAY_SHERIFF_SIGNUP 同批 2 号超时后提交阶段墙钟推进 %ims，3-9 号按时上警不受误杀',
    async (driftMs) => {
      const { deps, state, start } = await table('DAY_SHERIFF_SIGNUP');
      const submit = deps.registry.submit.bind(deps.registry);
      vi.spyOn(deps.registry, 'submit').mockImplementation(async (...args) => {
        const res = await submit(...args);
        vi.setSystemTime(Date.now() + driftMs);
        return res;
      });
      const agent = modelAgent(deps.gameId, ({ ctx }) =>
        ctx.pending === 'sheriff-signup'
          ? { action: 'signup', reason: `上警-${ctx.self.seat}` }
          : { action: 'speak', speech: '正常发言', reason: '后续阶段' },
      );
      const running = runGame({
        ...deps,
        phaseTimers: { ...DEFAULT_PHASE_TIMERS, sheriffSignupMs: 20_000 },
        async decide(input) {
          if (input.phase === 'DAY_SHERIFF_SIGNUP' && input.seat === 2) {
            await new Promise((resolve) => setTimeout(resolve, 4_000));
          }
          return agent(input);
        },
      });
      await vi.advanceTimersByTimeAsync(4_000);
      const { record } = await running;
      const added = record.events.slice(state.seq);
      const signups = added
        .filter((e) => e.type === 'SHERIFF_SIGNUP')
        .map((e) => e.payload as GameEventMap['SHERIFF_SIGNUP']);
      expect(signups.find((s) => s.seat === 2)).toEqual({ seat: 2, run: false });
      for (const seat of [3, 4, 5, 6, 7, 8, 9]) {
        expect(signups.find((s) => s.seat === seat)).toEqual({ seat, run: true });
      }
      expect(
        added
          .filter((e) => e.type === 'DEGRADED')
          .map((e) => (e.payload as GameEventMap['DEGRADED']).seat),
      ).toEqual([2]);
      expect(
        added
          .filter(
            (e) =>
              e.type === 'AI_THOUGHT' &&
              (e.payload as GameEventMap['AI_THOUGHT']).phase === 'DAY_SHERIFF_SIGNUP',
          )
          .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).seat)
          .sort(),
      ).toEqual([3, 4, 5, 6, 7, 8, 9]);
      expect(added.find((e) => e.type === 'SHERIFF_SIGNUP')?.ts).toBe(start + 4_000);
    },
  );

  it('NIGHT_WOLVES 同批超时在首个快席提交前推进 1ms，快席仍保留原选择', async () => {
    const { deps, state, start } = await table('NIGHT_WOLVES', 2);
    const getGame = deps.registry.getGame.bind(deps.registry);
    let advanced = false;
    vi.spyOn(deps.registry, 'getGame').mockImplementation(async (...args) => {
      const current = await getGame(...args);
      if (!advanced && Date.now() >= start + 4_000) {
        advanced = true;
        vi.setSystemTime(start + 4_001);
      }
      return current;
    });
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
    expect(advanced).toBe(true);
    expect(added.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject([
      { payload: { seat: 4, target: 'abstain', confirmed: true } },
      { payload: { seat: 8, target: 5, confirmed: true } },
      { payload: { seat: 1, target: 5, confirmed: true } },
    ]);
    expect(added.filter((e) => e.type === 'DEGRADED')).toHaveLength(1);
  });

  it.each([400, 408] as const)(
    'DAY_SHERIFF_SIGNUP 同批一席立即返回 HTTP %i 时，2 号在阶段截止瞬间不可绕过超时',
    async (status) => {
      const { deps, state, start } = await table('DAY_SHERIFF_SIGNUP');
      const deadline = start + 1_000;
      let decidedCount = 0;
      let postDecideNowReads = 0;
      let crossed = false;
      const llm = createLlmAgent({
        gameId: deps.gameId,
        mode: 'slaughter-side',
        decideFn: (config, input) =>
          decide(
            {
              ...config,
              async fetchImpl() {
                if (input.ctx.self.seat === 3) return chatResponse({}, status);
                const content = JSON.stringify({ action: 'signup', reason: '想上警' });
                return chatResponse({ choices: [{ message: { role: 'assistant', content } }] });
              },
            },
            input,
          ),
      });

      const { record } = await runGame({
        ...deps,
        phaseTimers: { ...DEFAULT_PHASE_TIMERS, sheriffSignupMs: 1_000 },
        now() {
          // 第 1 次是末席 decideInWindow 结束时的截止检查；第 2 次即结算/提交时刻。
          if (decidedCount === 8 && ++postDecideNowReads === 2 && !crossed) {
            crossed = true;
            vi.setSystemTime(deadline);
          }
          return Date.now();
        },
        async decide(input) {
          const out = await llm(input);
          if (input.phase === 'DAY_SHERIFF_SIGNUP') decidedCount += 1;
          return out;
        },
      });

      expect(crossed).toBe(true);
      const added = record.events.slice(state.seq);
      const seat2 = added.find(
        (e) => e.type === 'SHERIFF_SIGNUP' && (e.payload as { seat: number }).seat === 2,
      );
      expect(seat2).toMatchObject({ ts: deadline, payload: { seat: 2, run: false } });
      expect(
        added.filter(
          (e) => e.type === 'DEGRADED' && (e.payload as GameEventMap['DEGRADED']).seat === 2,
        ),
      ).toMatchObject([{ payload: { seat: 2, phase: 'DAY_SHERIFF_SIGNUP', reason: 'timeout' } }]);
      expect(
        added.filter(
          (e) => e.type === 'AI_THOUGHT' && (e.payload as GameEventMap['AI_THOUGHT']).seat === 2,
        ),
      ).toEqual([]);
    },
  );

  it.each([400, 408] as const)(
    'NIGHT_WOLVES 同批一席立即返回 HTTP %i 时，其余两狼在阶段截止瞬间不可绕过超时',
    async (status) => {
      const { deps, state, start } = await table('NIGHT_WOLVES', 2);
      const deadline = start + 1_000;
      let decidedCount = 0;
      let postDecideNowReads = 0;
      let crossed = false;
      const llm = createLlmAgent({
        gameId: deps.gameId,
        mode: 'slaughter-side',
        decideFn: (config, input) =>
          decide(
            {
              ...config,
              async fetchImpl() {
                if (input.ctx.self.seat === 4) return chatResponse({}, status);
                const content = JSON.stringify({ action: 'kill', target: 5, reason: '狼票' });
                return chatResponse({ choices: [{ message: { role: 'assistant', content } }] });
              },
            },
            input,
          ),
      });

      const { record } = await runGame({
        ...deps,
        maxSteps: 3,
        phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 1_000 },
        now() {
          if (decidedCount === 3 && ++postDecideNowReads === 2 && !crossed) {
            crossed = true;
            vi.setSystemTime(deadline);
          }
          return Date.now();
        },
        async decide(input) {
          const out = await llm(input);
          if (input.phase === 'NIGHT_WOLVES') decidedCount += 1;
          return out;
        },
      });

      expect(crossed).toBe(true);
      const added = record.events.slice(state.seq);
      expect(added.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject([
        { ts: deadline, payload: { seat: 4, target: 'abstain', confirmed: true } },
        { ts: deadline, payload: { seat: 8, target: 'abstain', confirmed: true } },
        { ts: deadline, payload: { seat: 1, target: 'abstain', confirmed: true } },
      ]);
      expect(added.filter((e) => e.type === 'AI_THOUGHT')).toEqual([]);
    },
  );

  it('NIGHT_WOLVES 同批一席早于截止返回 timedOut 但未拖到截止，其余席位提交跨线仍须超时', async () => {
    const { deps, state, start } = await table('NIGHT_WOLVES', 2);
    const deadline = start + 1_000;
    const getGame = deps.registry.getGame.bind(deps.registry);
    let resolved = 0;
    let readyToCommit = false;
    let crossed = false;
    vi.spyOn(deps.registry, 'getGame').mockImplementation(async (...args) => {
      const current = await getGame(...args);
      if (resolved === 3) readyToCommit = true;
      return current;
    });
    const agent = modelAgent(deps.gameId, ({ ctx }) => ({
      action: 'kill',
      target: 5,
      reason: `席位-${ctx.self.seat}`,
    }));
    const { record } = await runGame({
      ...deps,
      maxSteps: 3,
      phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 1_000 },
      now() {
        if (readyToCommit && !crossed) {
          crossed = true;
          vi.setSystemTime(deadline);
        }
        return Date.now();
      },
      async decide(input) {
        const out = input.seat === 4 ? { action: undefined, timedOut: true } : await agent(input);
        resolved += 1;
        return out;
      },
    });
    expect(crossed).toBe(true);
    const added = record.events.slice(state.seq);
    expect(added.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject([
      { ts: deadline, payload: { seat: 4, target: 'abstain', confirmed: true } },
      { ts: deadline, payload: { seat: 8, target: 'abstain', confirmed: true } },
      { ts: deadline, payload: { seat: 1, target: 'abstain', confirmed: true } },
    ]);
    expect(added.filter((e) => e.type === 'AI_THOUGHT')).toEqual([]);
  });

  it('M11 · 同局重入改选调长模型配置时，流式增量仍受原 delivery 截止点约束', async () => {
    const { deps, start } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const submit = deps.registry.submit.bind(deps.registry);
    const stop = new Error('拒绝写入后中断');
    vi.spyOn(deps.registry, 'submit').mockImplementationOnce(async (...args) => {
      await submit(...args);
      throw stop;
    });

    const first = modelAgent(deps.gameId, () => ({ action: 'expose', reason: '首次非法' }));
    await expect(runGame({ ...deps, decide: first })).rejects.toBe(stop);

    vi.stubEnv('LLM_TIMEOUT_MS', '30000');
    vi.setSystemTime(start + 3_999);
    await runGame({
      ...deps,
      async decide(input) {
        input.delivery?.();
        input.onSpeechDelta?.('及时');
        vi.setSystemTime(start + 4_000);
        input.onSpeechDelta?.('迟到');
        return {
          action: { type: 'SPEECH', seat: 2, ts: Date.now(), text: '迟到' },
          thought: { reason: '迟到动机' },
        };
      },
    });
    const deltas = deps.output.emit.mock.calls.filter(([c]) => !c.final).map(([c]) => c.text);
    expect(deltas).toEqual(['及时']);
  });
});
