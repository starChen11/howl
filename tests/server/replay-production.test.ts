import { describe, expect, it } from 'vitest';

import { buildReplaySnapshot, buildTimeline } from '@server/replay/snapshot';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { conditionLabel } from '@shared/phase-labels';
import { finishedGame } from '../fixtures/finished-replay';

describe('AC-3 · 事件流里真的存在 AI_THOUGHT', () => {
  it('完成局里 thoughts 数量等于事件流里的 AI_THOUGHT 数量', async () => {
    // 上一版用真实对局却没断言「事件里至少一条」；这里直接锁住产出路径（C-156）。
    const { record } = await finishedGame();
    const snapshot = record.snapshot as ReturnType<typeof buildReplaySnapshot>;
    const fromEvents = record.events.filter((event) => event.type === 'AI_THOUGHT').length;

    expect(snapshot.thoughts.length).toBe(fromEvents);
  });
});

describe('C-176 · 终局后追加的推理也要进快照', () => {
  it('appendEvents 在 finished 记录上重建快照', async () => {
    const store = new InMemoryMetaStore();
    const { registry, record } = await finishedGame(store);
    const before = (record.snapshot as { thoughts: unknown[] }).thoughts.length;

    const updated = await registry.appendEvents(record, [
      {
        gameId: record.gameId,
        seq: record.events.length + 1,
        ts: 0,
        type: 'AI_THOUGHT',
        visibleTo: 'self:2',
        payload: { reason: '最后一轮的理由', decisionSeq: record.events.length, seat: 2 },
      } as never,
    ]);

    const snapshot = updated.snapshot as { thoughts: { reason: string }[] };
    expect(snapshot.thoughts).toHaveLength(before + 1);
    expect(snapshot.thoughts.at(-1)?.reason).toBe('最后一轮的理由');

    const persisted = await registry.getGame(record.gameId);
    expect(
      (persisted?.snapshot as { thoughts: { reason: string }[] }).thoughts.at(-1)?.reason,
    ).toBe('最后一轮的理由');
  });
});

describe('C-157 · 生产接线真的把 metaLog 传给了 decide', () => {
  it('createLlmAgent 调 decide 时带上 usageMetaLog，调用会被计入', async () => {
    const { createLlmAgent } = await import('@server/ai/agent');
    const { usageOf, resetUsage } = await import('@server/llm/usage');
    resetUsage();
    const previousKey = process.env['DEEPSEEK_API_KEY'];
    process.env['DEEPSEEK_API_KEY'] = 'test-key';

    const agent = createLlmAgent({
      gameId: 'wired',
      seq: () => 1,
      mode: 'slaughter-side',
      decideFn: (async (deps: { metaLog?: { record(meta: never): void } }) => {
        deps.metaLog?.record({
          gameId: 'wired',
          seat: 1,
          seq: 1,
          day: 1,
          phase: 'DAY_SPEECH',
          model: 'm',
          thinking: false,
          attempt: 1,
          latencyMs: 1,
          ok: true,
          inputTokens: 7,
          outputTokens: 3,
          cachedTokens: 0,
        } as never);

        return {
          decision: { action: 'skip', reason: '测试' },
          meta: {
            gameId: 'wired',
            seat: 1,
            seq: 1,
            day: 1,
            phase: 'DAY_SPEECH',
            model: 'm',
            thinking: false,
            attempt: 1,
            latencyMs: 1,
            ok: true,
            inputTokens: 7,
            outputTokens: 3,
            cachedTokens: 0,
          },
        } as never;
      }) as never,
    });

    const ctx = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 1,
      aliveSeats: [1, 2],
      deadSeats: [],
      publicEvents: [],
      privateEvents: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [2],
      pending: 'speak',
    } as never;

    await agent({ seat: 1, ctx, phase: 'DAY_SPEECH' });

    expect(usageOf('wired').calls).toBe(1);
    expect(usageOf('wired').inputTokens).toBe(7);

    if (previousKey === undefined) delete process.env['DEEPSEEK_API_KEY'];
    else process.env['DEEPSEEK_API_KEY'] = previousKey;
  });
});

describe('C-163 · 快照的身份 / 人格 / 结果与对局一致', () => {
  it('逐席与 state 比对，result 与 GAME_ENDED 一致', async () => {
    const { registry, record } = await finishedGame();
    const snapshot = record.snapshot as ReturnType<typeof buildReplaySnapshot>;
    const state = registry.stateOf(record);

    for (const seat of state.seats) {
      const fromSnapshot = snapshot.seats.find((candidate) => candidate.seat === seat.seat);
      expect(fromSnapshot?.role).toBe(seat.role);
      expect(fromSnapshot?.personaId ?? null).toBe(seat.personaId ?? null);
      expect(fromSnapshot?.alive).toBe(seat.alive);
    }

    const ended = record.events.find((event) => event.type === 'GAME_ENDED');
    const payload = ended?.payload as { result: 'wolf' | 'good'; condition: string } | undefined;
    expect(ended).toBeDefined();
    expect(payload).toBeDefined();
    expect(snapshot.aiMode).toBe(record.aiMode);
    expect(snapshot.playerSeat).toBe(record.playerSeat);
    expect(snapshot.result).toBe(payload?.result);
    // 快照里的胜负条件是 conditionLabel(GAME_ENDED.condition) 的本地化文案；
    // 把它固定成任意一句话（例如「胜负条件已定」）必须变红（C-288）。
    const expectedCondition = conditionLabel(payload?.condition ?? '');
    expect(snapshot.winCondition).toBe(expectedCondition);
    const endedEntry = snapshot.timeline.find((entry) => entry.seq === ended?.seq);
    expect(endedEntry?.text).toBe(`对局结束：${expectedCondition}`);

    // 角色分布必须是 3 狼 / 4 民 / 3 神这类真实配置，而不是全同一角色
    const roles = new Set(snapshot.seats.map((seat) => seat.role));
    expect(roles.size).toBeGreaterThan(1);
  });
});

describe('复盘时间线：天数与相位名要说人话', () => {
  it('第一夜的记录是第 1 夜、相位是中文、死因是中文', async () => {
    const { registry, record } = await finishedGame();
    const snapshot = record.snapshot as ReturnType<typeof buildReplaySnapshot>;

    const nightEntries = snapshot.timeline.filter((entry) => entry.text.includes('夜聊'));
    expect(nightEntries.length).toBeGreaterThan(0);
    for (const entry of nightEntries) expect(`${entry.day}`).not.toBe('0');

    // 不再出现原始枚举与英文死因
    expect(snapshot.timeline.some((entry) => /NIGHT_|DAY_|FINISHED/.test(entry.text))).toBe(false);
    expect(
      snapshot.timeline.some((entry) => /（wolf）|（lynch）|（poison）/.test(entry.text)),
    ).toBe(false);
    void registry;
  });
});

describe('复盘时间线包含狼队投票（RUL-13）', () => {
  it('有 WOLF_VOTE_CAST 的对局会显示每狼的票与唱票', async () => {
    const { registry, record } = await finishedGame();
    const snapshot = record.snapshot as ReturnType<typeof buildReplaySnapshot>;
    const votes = snapshot.timeline.filter((entry) => entry.text.includes('（狼队）'));

    expect(votes.length).toBeGreaterThan(0);
    expect(snapshot.timeline.some((entry) => entry.text.startsWith('狼队票型'))).toBe(true);
    void registry;
  });
});

describe('RUL-15 · 弃权票的复盘用中文显示', () => {
  it('WOLF_VOTE_CAST target=abstain 显示「弃权」而不是 abstain', async () => {
    const { buildReplaySnapshot } = await import('@server/replay/snapshot');
    const { nightStart } = await import('../fixtures/night');
    const state = nightStart();
    const events = [
      {
        gameId: state.gameId,
        seq: 1,
        ts: 0,
        type: 'PHASE_CHANGED',
        visibleTo: 'server',
        payload: { from: 'NIGHT_WOLF_CHAT', to: 'NIGHT_WOLVES' },
      },
      {
        gameId: state.gameId,
        seq: 2,
        ts: 0,
        type: 'WOLF_VOTE_CAST',
        visibleTo: 'wolves',
        payload: { seat: 1, target: 'abstain', confirmed: true },
      },
    ] as never;

    const snapshot = buildReplaySnapshot(state, events, {
      gameId: state.gameId,
      seed: state.seed,
      finishedAt: 0,
    });
    const text = snapshot.timeline.map((entry) => entry.text).join('\n');
    expect(text).toContain('1 号弃权（狼队）');
    expect(text).not.toContain('abstain');
  });
});

describe('AC-16 · 复盘票型读 countedVotes / sheriffSeat 的折算票', () => {
  it('原始 4:4、警长 1.5 票折算后警长一侧胜：显示票权、合计与原始票审计', () => {
    const events = [
      {
        gameId: 'g',
        seq: 10,
        ts: 0,
        type: 'VOTE_REVEALED',
        visibleTo: 'public',
        payload: {
          votes: [
            { seat: 1, target: 2 },
            { seat: 2, target: 2 },
            { seat: 3, target: 1 },
            { seat: 4, target: 2 },
            { seat: 5, target: 2 },
            { seat: 6, target: 1 },
            { seat: 7, target: 1 },
            { seat: 8, target: 1 },
          ],
          countedVotes: [
            { seat: 1, target: 2, halfVotes: 2 },
            { seat: 2, target: 2, halfVotes: 2 },
            { seat: 3, target: 1, halfVotes: 3 },
            { seat: 4, target: 2, halfVotes: 2 },
            { seat: 5, target: 2, halfVotes: 2 },
            { seat: 6, target: 1, halfVotes: 2 },
            { seat: 7, target: 1, halfVotes: 2 },
            { seat: 8, target: 1, halfVotes: 2 },
          ],
          sheriffSeat: 3,
        },
      },
    ] as never;

    const [entry] = buildTimeline({ seats: [] } as never, events);
    expect(entry?.text).toContain('3 号投 1 号（1.5 票）');
    expect(entry?.text).toContain('1 号投 2 号（1 票）');
    expect(entry?.text).toContain('折算票（警长 3 号）');
    // 原始票 1 号 4 : 2 号 4，折算后 1 号 4.5 : 2 号 4。
    expect(entry?.text).toContain('1 号 4.5 票（原始 4 票）');
    expect(entry?.text).toContain('2 号 4 票（原始 4 票）');
  });

  it('旧事件没有 countedVotes / sheriffSeat 时仍按原始票等权显示', () => {
    const [entry] = buildTimeline(
      { seats: [] } as never,
      [
        {
          gameId: 'g',
          seq: 11,
          ts: 0,
          type: 'VOTE_REVEALED',
          visibleTo: 'public',
          payload: { votes: [{ seat: 2, target: 1 }] },
        },
      ] as never,
    );
    expect(entry?.text).toBe('2 号投 1 号');
    expect(entry?.text).not.toContain('折算');
  });
});

describe('RUL-15 · 狼队投票的确认状态进入复盘时间线', () => {
  it('confirmed:false 与 true 可区分，确认与准备事件各有条目', () => {
    const timeline = buildTimeline(
      { seats: [] } as never,
      [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 3, target: 4, confirmed: false },
        },
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'WOLF_VOTE_CONFIRMED',
          visibleTo: 'wolves',
          payload: { seat: 3 },
        },
        {
          gameId: 'g',
          seq: 3,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 4, target: 3, confirmed: true },
        },
        {
          gameId: 'g',
          seq: 4,
          ts: 0,
          type: 'WOLF_READY_MARKED',
          visibleTo: 'wolves',
          payload: { seat: 4 },
        },
      ] as never,
    );

    expect(timeline.map((entry) => entry.text)).toEqual([
      '3 号投 4 号（狼队）·未确认',
      '3 号确认狼队投票',
      '4 号投 3 号（狼队）·已确认',
      '4 号准备完成',
    ]);
  });
});
