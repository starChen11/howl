import { describe, expect, it } from 'vitest';

import type { GameState, SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';

import { dayAnnounceEntry } from '@engine/phases/day';
import {
  nextSheriffSpeaker,
  pendingSheriffVoters,
  pendingSignups,
  pendingWithdrawals,
} from '@engine/phases/sheriff';
import { replay } from '@engine/replay';
import { step } from '@engine/step';

import { anyRoleSeat, nightTrace } from '../fixtures/night';
import { reachDay, speakAll } from '../fixtures/day';
import { skipLastWords, skipSheriffElection, sheriffSignupTrace } from '../fixtures/sheriff';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';

/**
 * RFC-024 · 首夜与放逐遗言。
 *
 * 这里的用例尽量沿真实路径推进：首夜先过竞选/死讯，再用 `SPEECH` / `SPEECH_SKIP`
 * 走完遗言；放逐则从真实的白天投票进入。只有「第二夜不再给遗言」「终局跳过」和
 * 警徽来源映射需要直接构造残局，因为它们的触发点不在首夜。
 */

/** 从开局走到遗言：可指定狼刀、毒药或解药目标。 */
function toFirstNightLastWords(
  options: {
    killTarget?: SeatId;
    poisonTarget?: SeatId;
    heal?: boolean;
  } = {},
): { state: GameState; events: GameEvent[] } {
  if (options.poisonTarget === undefined && options.heal !== true) {
    // 单死路径复用 sheriffSignupTrace（它会做狼刀 + 查验 + 女巫不用药）。
    const trace = sheriffSignupTrace({
      ...(options.killTarget === undefined ? {} : { killTarget: options.killTarget }),
    });
    const skipped = skipSheriffElection(trace.state, { skipLastWords: false });
    return { state: skipped.state, events: [...trace.events, ...skipped.events] };
  }

  const trace = nightTrace(20_261_117);
  let current = trace.state;
  const events: GameEvent[] = [...trace.events];
  const push = (action: Parameters<typeof step>[1]) => {
    const result = step(current, action);
    current = result.state;
    events.push(...result.events);
  };

  const killTarget =
    options.killTarget ??
    current.seats.find((seat) => seat.alive && seat.role === 'villager')?.seat;
  if (killTarget === undefined) throw new Error('没有可刀目标');
  push({
    type: 'WOLF_KILL',
    ts: 201,
    seat: anyRoleSeat(current, 'wolf'),
    target: killTarget,
  });

  const seer = current.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat;
  if (seer === undefined) throw new Error('没有 seer');
  const checkTarget = current.seats.find((seat) => seat.alive && seat.role !== 'seer')?.seat;
  if (checkTarget === undefined) throw new Error('没有可查目标');
  push({ type: 'SEER_CHECK', ts: 202, seat: seer, target: checkTarget });

  const witch = current.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
  if (witch === undefined) throw new Error('没有 witch');
  if (options.poisonTarget !== undefined) {
    push({
      type: 'WITCH_ACT',
      ts: 203,
      seat: witch,
      potion: 'poison',
      target: options.poisonTarget,
    });
  } else {
    push({ type: 'WITCH_ACT', ts: 203, seat: witch, potion: 'heal', target: killTarget });
  }

  const skipped = skipSheriffElection(current, { skipLastWords: false });
  return { state: skipped.state, events: [...events, ...skipped.events] };
}

/** 指定候选人走完整个竞选，返回竞选结果之后的真实状态。 */
function electionWithCandidate(state: GameState, candidate: SeatId): GameState {
  let current = state;
  while (current.phase === 'DAY_SHERIFF_SIGNUP') {
    const seat = pendingSignups(current)[0];
    if (seat === undefined) break;
    current = step(current, {
      type: 'SHERIFF_SIGNUP',
      ts: 210,
      seat,
      run: seat === candidate,
    }).state;
  }
  while (current.phase === 'DAY_SHERIFF_SPEECH' || current.phase === 'DAY_SHERIFF_PK') {
    const seat = nextSheriffSpeaker(current);
    if (seat === undefined) break;
    current = step(current, { type: 'SPEECH_SKIP', ts: 211, seat }).state;
  }
  while (current.phase === 'DAY_SHERIFF_WITHDRAW') {
    const seat = pendingWithdrawals(current)[0];
    if (seat === undefined) break;
    current = step(current, {
      type: 'SHERIFF_WITHDRAW',
      ts: 212,
      seat,
      withdraw: false,
    }).state;
  }
  while (current.phase === 'DAY_SHERIFF_VOTE' || current.phase === 'DAY_SHERIFF_RUNOFF') {
    const seat = pendingSheriffVoters(current)[0];
    if (seat === undefined) break;
    current = step(current, { type: 'SHERIFF_VOTE', ts: 213, seat, target: candidate }).state;
  }
  return current;
}

/** 白天放逐：全员投给同一目标，并收集最后一步产生的事件。 */
function lynchRun(state: GameState, victim: SeatId): { state: GameState; events: GameEvent[] } {
  const voting = speakAll(state);
  const alive = voting.seats.filter((seat) => seat.alive).map((seat) => seat.seat);
  let current = voting;
  let events: GameEvent[] = [];
  for (const seat of alive) {
    const result = step(current, { type: 'VOTE', ts: 220, seat, target: victim });
    current = result.state;
    events = result.events;
  }
  return { state: current, events };
}

function lynch(state: GameState, victim: SeatId): GameState {
  return lynchRun(state, victim).state;
}

describe('AC-1 / AC-9 · 首夜死者按座位升序进入遗言，且可完整重放', () => {
  it('多死时 seats 升序、mode=first-night，事件顺序在死讯之后', () => {
    const initial = nightTrace(20_261_117).state;
    const villager = initial.seats.find((seat) => seat.role === 'villager')?.seat;
    const wolf = initial.seats.find((seat) => seat.role === 'wolf')?.seat;
    if (villager === undefined || wolf === undefined) throw new Error('夹具缺角色');

    const at = toFirstNightLastWords({ killTarget: villager, poisonTarget: wolf });
    expect(at.state.phase).toBe('DAY_LAST_WORDS');
    expect(at.state.lastWords?.mode).toBe('first-night');
    expect(at.state.lastWords?.seats).toEqual(
      [...(at.state.lastWords?.seats ?? [])].sort((a, b) => a - b),
    );
    expect(at.state.lastWords?.seats).toEqual([villager, wolf].sort((a, b) => a - b));

    const startedIndex = at.events.findIndex((event) => event.type === 'DAY_STARTED');
    const diedIndex = at.events.findIndex((event) => event.type === 'PLAYER_DIED');
    const wordsIndex = at.events.findIndex((event) => event.type === 'LAST_WORDS_STARTED');
    expect(startedIndex).toBeGreaterThanOrEqual(0);
    expect(diedIndex).toBeGreaterThan(startedIndex);
    expect(wordsIndex).toBeGreaterThan(diedIndex);

    expect(replay(at.events)).toEqual(at.state);
  });
});

describe('AC-8 · 玩家与 AI 都用 SPEECH / SPEECH_SKIP 推进', () => {
  it('只能按顺序发言；说话与跳过都写入公开事件', () => {
    const initial = nightTrace(20_261_117).state;
    const villager = initial.seats.find((seat) => seat.role === 'villager')?.seat;
    const wolf = initial.seats.find((seat) => seat.role === 'wolf')?.seat;
    if (villager === undefined || wolf === undefined) throw new Error('夹具缺角色');
    let current = toFirstNightLastWords({ killTarget: villager, poisonTarget: wolf }).state;
    const [first, second] = [...(current.lastWords?.seats ?? [])];
    if (first === undefined || second === undefined) throw new Error('需要两名死者');

    const early = step(current, { type: 'SPEECH_SKIP', ts: 221, seat: second });
    expect(early.events[0]?.payload).toEqual(expect.objectContaining({ code: 'NOT_YOUR_TURN' }));

    const spoken = step(current, { type: 'SPEECH', ts: 222, seat: first, text: '我先走了' });
    expect(spoken.events[0]).toEqual(
      expect.objectContaining({
        type: 'LAST_WORDS',
        visibleTo: 'public',
        payload: { seat: first, text: '我先走了' },
      }),
    );
    current = spoken.state;
    expect(current.lastWords?.spoken).toEqual([first]);

    const skipped = step(current, { type: 'SPEECH_SKIP', ts: 223, seat: second });
    expect(skipped.events[0]).toEqual(
      expect.objectContaining({
        type: 'LAST_WORDS_SKIPPED',
        visibleTo: 'public',
        payload: { seat: second },
      }),
    );
    expect(skipped.state.phase).toBe('DAY_SPEECH');
  });
});

describe('AC-2 · 首夜 hunter：先遗言，再决定是否开枪', () => {
  it('被狼刀死 → 遗言结束后进入 NIGHT_HUNTER_SHOOT', () => {
    const trace = sheriffSignupTrace({});
    const hunter = anyRoleSeat(trace.state, 'hunter');
    const at = toFirstNightLastWords({ killTarget: hunter });
    expect(at.state.phase).toBe('DAY_LAST_WORDS');

    const after = skipLastWords(at.state).state;
    expect(after.phase).toBe('NIGHT_HUNTER_SHOOT');

    const shot = step(after, { type: 'HUNTER_SHOOT', ts: 230, seat: hunter });
    expect(shot.state.phase).toBe('DAY_SPEECH');
    // 被枪杀者不再获得遗言。
    expect(shot.events.some((event) => event.type === 'LAST_WORDS_STARTED')).toBe(false);
  });

  it('被毒死 → 不给开枪阶段', () => {
    const trace = sheriffSignupTrace({});
    const hunter = anyRoleSeat(trace.state, 'hunter');
    const at = toFirstNightLastWords({ poisonTarget: hunter });

    const after = skipLastWords(at.state).state;
    expect(after.phase).toBe('DAY_SPEECH');
  });

  it('同目标既被刀又被毒 → 死因按毒药，hunter 不开枪（RUL-11）', () => {
    const trace = sheriffSignupTrace({});
    const hunter = anyRoleSeat(trace.state, 'hunter');
    const at = toFirstNightLastWords({ killTarget: hunter, poisonTarget: hunter });
    expect(skipLastWords(at.state).state.phase).toBe('DAY_SPEECH');
  });
});

describe('AC-12 / FR-9 · 遗言公开事件不泄露猎人身份', () => {
  it('首夜狼刀猎人：LAST_WORDS_STARTED 只带公开字段，遗言后仍进入开枪', () => {
    const trace = sheriffSignupTrace({});
    const hunter = anyRoleSeat(trace.state, 'hunter');
    const at = toFirstNightLastWords({ killTarget: hunter });
    const started = at.events.find((event) => event.type === 'LAST_WORDS_STARTED');

    expect(started?.visibleTo).toBe('public');
    expect(started?.payload).toEqual({ day: 1, seats: [hunter], mode: 'first-night' });
    expect(started?.payload).not.toHaveProperty('hunterShotPending');
    expect(skipLastWords(at.state).state.phase).toBe('NIGHT_HUNTER_SHOOT');
  });

  it('放逐猎人：公开事件同样没有猎人标记，仍进入白天开枪', () => {
    const day = reachDay();
    const hunter = day.state.seats.find((seat) => seat.alive && seat.role === 'hunter')?.seat;
    if (hunter === undefined) throw new Error('没有 hunter');
    const at = lynchRun(day.state, hunter);
    const started = at.events.find((event) => event.type === 'LAST_WORDS_STARTED');

    expect(started?.visibleTo).toBe('public');
    expect(started?.payload).toEqual({ day: 1, seats: [hunter], mode: 'exile' });
    expect(started?.payload).not.toHaveProperty('hunterShotPending');
    expect(skipLastWords(at.state).state.phase).toBe('DAY_HUNTER_SHOOT');
  });
});

describe('AC-3 · 首夜遗言结束后的去向', () => {
  it('有存活警长 → DAY_SHERIFF_ORDER', () => {
    const trace = sheriffSignupTrace({});
    const candidate = trace.state.seats.find(
      (seat) => seat.seat !== trace.killTarget && seat.role === 'villager',
    )?.seat;
    if (candidate === undefined) throw new Error('没有候选人');
    const elected = electionWithCandidate(trace.state, candidate);
    expect(elected.phase).toBe('DAY_LAST_WORDS');
    expect(skipLastWords(elected).state.phase).toBe('DAY_SHERIFF_ORDER');
  });

  it('警长已在首夜死亡 → 先遗言，再移交；移交后回到警长定序', () => {
    const trace = sheriffSignupTrace({});
    const dead = trace.killTarget;
    const at = electionWithCandidate(trace.state, dead);
    expect(at.phase).toBe('DAY_LAST_WORDS');
    expect(at.sheriffSeat).toBe(dead);

    const transfer = skipLastWords(at).state;
    expect(transfer.phase).toBe('DAY_BADGE_TRANSFER');
    expect(transfer.badgeTransferFrom).toBe('DAY_LAST_WORDS');
    expect(transfer.lastWords?.mode).toBe('first-night');

    const successor = transfer.seats.find((seat) => seat.alive && seat.seat !== dead)?.seat;
    if (successor === undefined) throw new Error('没有接任者');
    const transferred = step(transfer, {
      type: 'BADGE_TRANSFER',
      ts: 240,
      seat: dead,
      target: successor,
    }).state;
    expect(transferred.phase).toBe('DAY_SHERIFF_ORDER');
  });

  it('竞选期自曝 → 首夜遗言结束后入夜', () => {
    const trace = sheriffSignupTrace({});
    const wolf = anyRoleSeat(trace.state, 'wolf');
    const exposed = step(trace.state, { type: 'SELF_EXPOSE', ts: 250, seat: wolf }).state;
    expect(exposed.phase).toBe('DAY_LAST_WORDS');
    expect(skipLastWords(exposed).state.phase).toBe('NIGHT_WOLF_CHAT');
  });
});

describe('AC-4 / AC-5 · 放逐先死亡、再遗言，然后才开枪 / 移交 / 入夜', () => {
  it('普通放逐 → mode=exile，遗言结束入夜；PLAYER_DIED 在前', () => {
    const day = reachDay();
    const victim = day.state.seats.find((seat) => seat.alive && seat.role === 'villager')?.seat;
    if (victim === undefined) throw new Error('没有 villager');
    const at = lynchRun(day.state, victim);

    expect(at.state.phase).toBe('DAY_LAST_WORDS');
    expect(at.state.lastWords).toEqual(
      expect.objectContaining({ seats: [victim], spoken: [], mode: 'exile' }),
    );
    const diedIndex = at.events.findIndex((event) => event.type === 'PLAYER_DIED');
    const wordsIndex = at.events.findIndex((event) => event.type === 'LAST_WORDS_STARTED');
    expect(diedIndex).toBeGreaterThanOrEqual(0);
    expect(wordsIndex).toBeGreaterThan(diedIndex);
    expect(skipLastWords(at.state).state.phase).toBe('NIGHT_WOLF_CHAT');
  });

  it('放逐 hunter → 遗言结束后进入 DAY_HUNTER_SHOOT', () => {
    const day = reachDay();
    const hunter = day.state.seats.find((seat) => seat.alive && seat.role === 'hunter')?.seat;
    if (hunter === undefined) throw new Error('没有 hunter');
    const at = lynch(day.state, hunter);
    expect(skipLastWords(at).state.phase).toBe('DAY_HUNTER_SHOOT');
  });

  it('放逐警长 → 遗言结束后移交，移交后入夜（按 DAY_LYNCH 语义）', () => {
    const base = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', { deadSeats: [2] });
    const state: GameState = {
      ...base,
      phase: 'DAY_BADGE_TRANSFER',
      day: 2,
      seq: 20,
      sheriffSeat: 2,
      badge: 'held',
      badgeTransferFrom: 'DAY_LAST_WORDS',
      lastWords: {
        seats: [2],
        spoken: [2],
        mode: 'exile',
      },
    };
    const transferred = step(state, { type: 'BADGE_TRANSFER', ts: 260, seat: 2, target: 'tear' });
    expect(transferred.state.badge).toBe('destroyed');
    expect(transferred.state.phase).toBe('NIGHT_WOLF_CHAT');
  });
});

describe('AC-6 / AC-11 · 不给遗言的场景', () => {
  it('第二夜起夜间死亡不再进入 DAY_LAST_WORDS', () => {
    const base = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', { deadSeats: [2] });
    const state: GameState = {
      ...base,
      phase: 'DAY_ANNOUNCE',
      day: 2,
      seq: 20,
      pendingDeaths: [2],
      dayAnnounced: true,
    };
    const drafts = dayAnnounceEntry(state);
    expect(drafts.some((draft) => draft.type === 'LAST_WORDS_STARTED')).toBe(false);
    expect(drafts.some((draft) => draft.type === 'DAY_STARTED')).toBe(true);
  });

  it('放逐最后一只 wolf → 终局跳过遗言', () => {
    const day = reachDay();
    const wolves = day.state.seats.filter((seat) => seat.role === 'wolf').map((seat) => seat.seat);
    const lastWolf = wolves[0];
    if (lastWolf === undefined) throw new Error('没有 wolf');
    const rigged: GameState = {
      ...day.state,
      seats: day.state.seats.map((seat) =>
        seat.role === 'wolf' && seat.seat !== lastWolf ? { ...seat, alive: false } : seat,
      ),
    };
    const at = lynch(rigged, lastWolf);
    expect(at.phase).toBe('FINISHED');
    expect(at.lastWords).toBeUndefined();
  });

  it('首夜判胜负先于遗言：最后一名神被刀 → 直接终局', () => {
    const base = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', { deadSeats: [4, 5] });
    const state: GameState = {
      ...base,
      phase: 'DAY_ANNOUNCE',
      day: 1,
      seq: 20,
      night: { killTarget: 6 },
    };
    const drafts = dayAnnounceEntry(state);
    expect(drafts.some((draft) => draft.type === 'GAME_ENDED')).toBe(true);
    expect(drafts.some((draft) => draft.type === 'LAST_WORDS_STARTED')).toBe(false);
  });
});
