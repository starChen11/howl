import { describe, expect, it } from 'vitest';

import { SEAT_IDS, type GameState, type SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';

import { step } from '@engine/step';
import { scriptedAgent } from '@server/ai/agent';
import { buildUserMessage } from '@server/llm/prompts/base';
import { toAction } from '@server/llm/to-action';
import {
  defaultActionFor,
  isPlayerPhase,
  pendingForPhase,
  runGame,
  seatToSpeak,
} from '@server/orchestrator';
import { project } from '@server/project';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { canSeeTruth } from '@server/view/truth';
import { skipSheriffElectionInRegistry } from '../helpers/sheriff';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';
import { anyRoleSeat } from '../fixtures/night';
import { sheriffSignupTrace, skipSheriffElection } from '../fixtures/sheriff';

/**
 * RFC-024 的服务端集成测试。
 *
 * 覆盖「玩家真的被问到遗言」「AI 用同一套 SPEECH / SPEAK 契约」「投影与提示词显示遗言」
 * 以及「未发言的死者不能提前看真相」。
 */

async function submit(
  registry: GameRegistry,
  session: Awaited<ReturnType<GameRegistry['createSession']>>,
  record: Awaited<ReturnType<GameRegistry['getGame']>>,
  action: Record<string, unknown>,
) {
  if (record === undefined) throw new Error('记录丢失');
  const result = await registry.submit(
    session,
    record,
    action as never,
    registry.stateOf(record).seq,
  );
  if (!result.ok) throw new Error(`提交失败：${result.code}`);
  return result.record;
}

/** seed=1 / 1 号是村民，且第一夜被狼刀。 */
async function atPlayerLastWords(): Promise<{
  registry: GameRegistry;
  session: Awaited<ReturnType<GameRegistry['createSession']>>;
  record: NonNullable<Awaited<ReturnType<GameRegistry['getGame']>>>;
}> {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  let record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 1,
    playerSeat: 1,
  });
  const state = registry.stateOf(record);
  expect(state.seats.find((seat) => seat.seat === 1)?.role).toBe('villager');

  for (let guard = 0; guard < 80; guard += 1) {
    const current = registry.stateOf(record);
    if (current.phase === 'DAY_SHERIFF_SIGNUP') {
      record = await skipSheriffElectionInRegistry(registry, session, record, {
        skipLastWords: false,
      });
      break;
    }
    if (current.phase === 'NIGHT_WOLF_CHAT') {
      const speaker = current.seats.find(
        (seat) =>
          seat.alive &&
          seat.role === 'wolf' &&
          !(current.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
      )?.seat;
      if (speaker !== undefined) {
        record = await submit(registry, session, record, {
          type: 'WOLF_CHAT',
          ts: 0,
          seat: speaker,
          text: '',
        });
        continue;
      }
      const notReady = current.seats.find(
        (seat) =>
          seat.alive && seat.role === 'wolf' && !(current.wolfReady ?? []).includes(seat.seat),
      )?.seat;
      if (notReady === undefined) break;
      record = await submit(registry, session, record, {
        type: 'WOLF_READY',
        ts: 0,
        seat: notReady,
      });
      continue;
    }
    if (current.phase === 'NIGHT_WOLVES') {
      const wolf = current.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
      if (wolf === undefined) break;
      record = await submit(registry, session, record, {
        type: 'WOLF_KILL',
        ts: 0,
        seat: wolf,
        target: 1,
      });
      continue;
    }
    if (current.phase === 'NIGHT_SEER') {
      const seer = current.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat;
      if (seer === undefined) break;
      record = await submit(registry, session, record, {
        type: 'SEER_CHECK',
        ts: 0,
        seat: seer,
        target: 2,
      });
      continue;
    }
    if (current.phase === 'NIGHT_WITCH') {
      const witch = current.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
      if (witch === undefined) break;
      record = await submit(registry, session, record, {
        type: 'WITCH_ACT',
        ts: 0,
        seat: witch,
        potion: 'none',
      });
      continue;
    }
    break;
  }

  if (record === undefined) throw new Error('记录丢失');
  expect(registry.stateOf(record).phase).toBe('DAY_LAST_WORDS');
  return { registry, session, record };
}

function lastWordsState(mode: 'first-night' | 'exile' = 'first-night'): GameState {
  const base = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', { deadSeats: [5, 7] });
  return {
    ...base,
    phase: 'DAY_LAST_WORDS',
    day: 1,
    seq: 20,
    lastWords: {
      seats: [5, 7],
      spoken: [],
      mode,
    },
  };
}

/** 沿真实首夜路径让猎人被狼刀，然后停在首夜遗言阶段并返回完整事件流。 */
function hunterFirstNightLastWords(): {
  state: GameState;
  events: GameEvent[];
  hunter: SeatId;
} {
  const probe = sheriffSignupTrace({});
  const hunter = anyRoleSeat(probe.state, 'hunter');
  const trace = sheriffSignupTrace({ killTarget: hunter });
  const skipped = skipSheriffElection(trace.state, { skipLastWords: false });
  return { state: skipped.state, events: [...trace.events, ...skipped.events], hunter };
}

describe('RFC-024 · 玩家与 AI 的遗言走同一套编排', () => {
  it('玩家被问到遗言，SPEECH 落成公开的 LAST_WORDS 事件', async () => {
    const { registry, session, record } = await atPlayerLastWords();
    expect(registry.stateOf(record).phase).toBe('DAY_LAST_WORDS');
    const reads: string[] = [];

    const result = await runGame({
      registry,
      session,
      input: {
        async read(prompt) {
          reads.push(prompt.kind);
          return reads.length === 1
            ? { kind: 'speak', text: '我的遗言：小心 3 号' }
            : { kind: 'skip' };
        },
        close() {},
      },
      output: { emit() {}, async flush() {} },
      decide: scriptedAgent,
      maxSteps: 500,
    });

    expect(reads.length).toBeGreaterThan(0);
    const words = result.record.events.find((event) => event.type === 'LAST_WORDS');
    expect(words).toBeDefined();
    expect(words?.visibleTo).toBe('public');
    expect(words?.payload).toEqual({
      seat: 1,
      text: '我的遗言：小心 3 号',
      speechSource: 'speaker',
    });

    const snapshot = buildReplaySnapshot(registry.stateOf(result.record), result.record.events, {
      gameId: result.record.gameId,
      seed: 1,
      finishedAt: 0,
    });
    expect(snapshot.timeline.some((entry) => entry.text.includes('遗言'))).toBe(true);
  });

  it('AI 死者在遗言阶段输出 SPEECH，而不是自曝或投票', async () => {
    const state = lastWordsState();
    const ctx = project({
      state,
      events: [],
      observer: 5,
      pending: 'last-words',
    });
    const decision = await scriptedAgent({ seat: 5, ctx, phase: 'DAY_LAST_WORDS' });

    expect(decision.action).toEqual(expect.objectContaining({ type: 'SPEECH', seat: 5 }));
  });

  it('pending / 行动者 / 默认动作都覆盖 DAY_LAST_WORDS', () => {
    const state = lastWordsState();
    expect(pendingForPhase('DAY_LAST_WORDS')).toBe('last-words');
    expect(isPlayerPhase('DAY_LAST_WORDS')).toBe(true);
    expect(seatToSpeak(state)).toBe(5);
    expect(defaultActionFor(state, 5)).toEqual(
      expect.objectContaining({ type: 'SPEECH_SKIP', seat: 5 }),
    );
  });
});

describe('RFC-024 · 投影、提示词与真相锁', () => {
  it('投影给出 seats / current / mode，且没有可指向目标', () => {
    const state = lastWordsState('exile');
    const ctx = project({
      state,
      events: [],
      observer: 5,
      pending: 'last-words',
    });

    expect(ctx.phase).toBe('DAY_LAST_WORDS');
    expect(ctx.lastWords).toEqual({
      seats: [5, 7],
      spoken: [],
      current: 5,
      selfSpoken: false,
      mode: 'exile',
    });
    expect(ctx.legalTargets).toEqual([]);
  });

  it('AI 提示词明确写出遗言阶段与「已出局」', () => {
    const state = lastWordsState();
    const ctx = project({
      state,
      events: [],
      observer: 5,
      pending: 'last-words',
    });
    const prompt = buildUserMessage(ctx);

    expect(prompt).toContain('遗言阶段');
    expect(prompt).toContain('你已经出局');
    expect(prompt).toContain('发表遗言用 speak');
  });

  it('AC-12 / FR-9 · 首夜狼刀猎人：所有观察者的公开投影都不含猎人身份标记', () => {
    const { state, events, hunter } = hunterFirstNightLastWords();
    expect(state.phase).toBe('DAY_LAST_WORDS');

    for (const observer of SEAT_IDS) {
      const ctx = project({ state, events, observer, pending: 'last-words' });
      const started = ctx.publicEvents.filter((event) => event.type === 'LAST_WORDS_STARTED');
      expect(started).toHaveLength(1);
      expect(started[0]?.visibleTo).toBe('public');
      expect(started[0]?.payload).toEqual({
        day: 1,
        seats: [hunter],
        mode: 'first-night',
      });
      expect(started[0]?.payload).not.toHaveProperty('hunterShotPending');
      expect(ctx.lastWords).toEqual({
        seats: [hunter],
        spoken: [],
        current: hunter,
        selfSpoken: false,
        mode: 'first-night',
      });
      expect(JSON.stringify(ctx)).not.toContain('hunterShotPending');
    }
  });

  it('AC-2 · 猎人身份不由公开事件携带，但首夜遗言后仍进入 NIGHT_HUNTER_SHOOT', () => {
    const { state, hunter } = hunterFirstNightLastWords();
    const skipped = step(state, { type: 'SPEECH_SKIP', ts: 300, seat: hunter });
    expect(skipped.state.phase).toBe('NIGHT_HUNTER_SHOOT');
  });

  it('toAction 允许在 DAY_LAST_WORDS 使用 speak，且不能自曝', () => {
    const speak = toAction(
      { action: 'speak', speech: '我先走了', reason: '没时间了' },
      { seat: 5, phase: 'DAY_LAST_WORDS', day: 1, legalTargets: [] },
      1,
    );
    expect(speak).toEqual({ action: expect.objectContaining({ type: 'SPEECH', seat: 5 }) });

    const expose = toAction(
      { action: 'expose', reason: '摊牌' },
      { seat: 5, phase: 'DAY_LAST_WORDS', day: 1, legalTargets: [] },
      1,
    );
    expect('reject' in expose).toBe(true);
  });

  it('遗言尚未发言的死者不能提前看真相；说完之后才开放', () => {
    const state = lastWordsState();
    expect(canSeeTruth(state, 5)).toBe(false);

    const after: GameState = {
      ...state,
      lastWords: { ...(state.lastWords as NonNullable<GameState['lastWords']>), spoken: [5] },
    };
    expect(canSeeTruth(after, 5)).toBe(true);
  });
});
