import { describe, expect, it } from 'vitest';

import type { GameState, SeatId } from '@shared/domain';
import { SEAT_IDS } from '@shared/domain';
import type { EventEnvelope, GameEvent, Visibility } from '@shared/events';
import { isVisibleTo } from '@shared/visibility';

import { applyEvent } from '@engine/apply';
import { createEmptyState } from '@engine/init';
import { currentSpeaker } from '@engine/phases/day';
import { replay } from '@engine/replay';
import { step } from '@engine/step';
import { project } from '@server/project';

import { lobbyState, startActionOf } from '../../fixtures/states';
import { sheriffSignupTrace, skipSheriffElection } from '../../fixtures/sheriff';
import { seatOfAliveRole, seatOfRole } from '../../helpers/roles';

/**
 * AC-8 / AC-9：分区的**独立**验证。
 *
 * 之前的写法是「投影的自己和自己比」——把 `GAME_STARTED`（含全员身份）塞进每个观察者的
 * privateEvents，测试照样全绿。这里在测试里**独立算一遍**期望集合：按 §2.3 折叠，
 * 逐条用 `isVisibleTo` 判定，再与投影输出比。
 */

/** 跑一局，收集完整事件流。 */
function playGame(seed: number): { state: GameState; events: EventEnvelope[] } {
  let state = lobbyState({ seed });
  const events: EventEnvelope[] = [];
  let ts = 1;

  for (let guard = 0; guard < 200 && state.phase !== 'FINISHED'; guard += 1) {
    const alive = state.seats.filter((seat) => seat.alive).map((seat) => seat.seat);
    const pick = (list: readonly SeatId[]): SeatId => list[(seed + guard) % list.length] as SeatId;
    let action;

    switch (state.phase) {
      case 'LOBBY':
        action = startActionOf(state, ts);
        break;
      case 'NIGHT_WOLF_CHAT': {
        const speaker = state.seats.find(
          (seat) =>
            seat.alive &&
            seat.role === 'wolf' &&
            !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
        )?.seat;
        if (speaker === undefined) {
          const notReady = state.seats.find(
            (seat) =>
              seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
          )?.seat;
          if (notReady === undefined) return { state, events };
          action = { type: 'WOLF_READY' as const, ts, seat: notReady };
          break;
        }
        action = { type: 'WOLF_CHAT' as const, ts, seat: speaker, text: '' };
        break;
      }
      case 'NIGHT_WOLVES': {
        const wolf = state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
        const victims = state.seats
          .filter((seat) => seat.alive && seat.role !== 'wolf')
          .map((seat) => seat.seat);
        if (wolf === undefined || victims.length === 0) return { state, events };
        action = { type: 'WOLF_KILL' as const, ts, seat: wolf, target: pick(victims) };
        break;
      }
      case 'NIGHT_SEER': {
        const seer = state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat;
        const targets = state.seats
          .filter((seat) => seat.alive && seat.role !== 'seer')
          .map((seat) => seat.seat);
        if (seer === undefined || targets.length === 0) return { state, events };
        action = { type: 'SEER_CHECK' as const, ts, seat: seer, target: pick(targets) };
        break;
      }
      case 'NIGHT_WITCH': {
        const witch = state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
        if (witch === undefined) return { state, events };
        action = { type: 'WITCH_ACT' as const, ts, seat: witch, potion: 'none' as const };
        break;
      }
      case 'NIGHT_HUNTER_SHOOT':
      case 'DAY_HUNTER_SHOOT': {
        const hunter = state.seats.find((seat) => seat.role === 'hunter')?.seat;
        if (hunter === undefined) return { state, events };
        action = { type: 'HUNTER_SHOOT' as const, ts, seat: hunter };
        break;
      }
      case 'DAY_SPEECH': {
        const spoken = new Set(state.speech?.spoken ?? []);
        const speaker = state.seats.find((seat) => seat.alive && !spoken.has(seat.seat))?.seat;
        if (speaker === undefined) return { state, events };
        action = { type: 'SPEECH_SKIP' as const, ts, seat: speaker };
        break;
      }
      case 'DAY_VOTE':
      case 'DAY_VOTE_RUNOFF': {
        const voter = state.seats.find(
          (seat) => seat.alive && !(state.votes ?? []).some((vote) => vote.seat === seat.seat),
        )?.seat;
        if (voter === undefined) return { state, events };
        action = {
          type: 'VOTE' as const,
          ts,
          seat: voter,
          target: state.phase === 'DAY_VOTE_RUNOFF' ? (state.runoff?.[0] as SeatId) : pick(alive),
        };
        break;
      }
      default:
        return { state, events };
    }

    const result = step(state, action);
    if (result.events[0]?.type === 'REJECTED') return { state, events };
    state = result.state;
    events.push(...result.events);
    ts += 1;
  }

  return { state, events };
}

/** 独立算一遍：按序折叠，逐条判定可见性。 */
function expectedVisibleSeqs(
  events: readonly EventEnvelope[],
  observer: SeatId,
): { publicSeqs: number[]; privateSeqs: number[] } {
  let cursor = createEmptyState();
  const publicSeqs: number[] = [];
  const privateSeqs: number[] = [];

  for (const event of events) {
    cursor = applyEvent(cursor, event as never);
    if (!isVisibleTo(event, observer, cursor)) continue;
    if (event.visibleTo === 'public') publicSeqs.push(event.seq);
    else privateSeqs.push(event.seq);
  }

  return { publicSeqs, privateSeqs };
}

const GAME = playGame(777);

describe('AC-8 / AC-9 · 分区与独立折叠结果一致', () => {
  it('9 个观察者的 public / private 集合都等于独立折叠的结果', () => {
    expect(GAME.events.length).toBeGreaterThan(10);

    for (const observer of SEAT_IDS) {
      const ctx = project({
        state: GAME.state,
        events: GAME.events,
        observer,
        pending: null,
      });
      const expected = expectedVisibleSeqs(GAME.events, observer);

      expect(
        ctx.publicEvents.map((event) => event.seq),
        `observer=${observer}`,
      ).toEqual(expected.publicSeqs);
      expect(
        ctx.privateEvents.map((event) => event.seq),
        `observer=${observer}`,
      ).toEqual(expected.privateSeqs);
    }
  });

  it('两个桶都不含任何 server 事件（含 GAME_STARTED 的全员身份）', () => {
    for (const observer of SEAT_IDS) {
      const ctx = project({ state: GAME.state, events: GAME.events, observer, pending: null });
      const all = [...ctx.publicEvents, ...ctx.privateEvents];

      expect(
        all.filter((event) => event.visibleTo === 'server'),
        `observer=${observer}`,
      ).toEqual([]);
      // GAME_STARTED 是 server 可见的：它绝不能出现在任何观察者的投影里
      expect(all.some((event) => event.type === 'GAME_STARTED')).toBe(false);
    }
  });

  it('public 与 private 的 seq 无交集', () => {
    for (const observer of SEAT_IDS) {
      const ctx = project({ state: GAME.state, events: GAME.events, observer, pending: null });
      const pub = new Set(ctx.publicEvents.map((event) => event.seq));
      const overlap = ctx.privateEvents.filter((event) => pub.has(event.seq));

      expect(overlap, `observer=${observer}`).toEqual([]);
    }
  });
});

describe('AC-8 / AC-9 / AC-26 · 降级分区取原动作与记录权限的交集', () => {
  const lobby = lobbyState({ seed: 777 });
  const start = step(lobby, startActionOf(lobby, 1));
  const wolf = seatOfRole(start.state, 'wolf');
  const seer = seatOfRole(start.state, 'seer');
  const voter = seatOfRole(start.state, 'villager');

  it('限定原频道、个人及服务端权限，未知或冲突记录仅保留审计', () => {
    const events = [...start.events];
    function add(seat: SeatId, phase: string | undefined, visibleTo: Visibility = 'public') {
      const seq = events.length + 1;
      events.push({
        gameId: start.state.gameId,
        seq,
        ts: seq,
        type: 'DEGRADED',
        visibleTo,
        payload: { seat, ...(phase === undefined ? {} : { phase }) },
      });
      return seq;
    }
    const team = add(wolf, 'NIGHT_WOLF_RUNOFF');
    const onlySelf = add(wolf, 'NIGHT_WOLF_CHAT', `self:${wolf}`);
    const ownCheck = add(seer, 'NIGHT_SEER', `self:${seer}`);
    const ballots = ['DAY_VOTE', 'DAY_VOTE_RUNOFF', 'DAY_SHERIFF_VOTE', 'DAY_SHERIFF_RUNOFF'].map(
      (phase) => add(voter, phase),
    );
    const publicSignup = add(voter, 'DAY_SHERIFF_SIGNUP');
    const limited = add(wolf, 'DAY_SHERIFF_SIGNUP', 'wolves');
    const ownBallot = add(wolf, 'DAY_VOTE', 'wolves');
    add(voter, 'DAY_VOTE', `self:${seer}`);
    add(wolf, 'NIGHT_WOLF_CHAT', 'server');
    add(wolf, 'NIGHT_WOLF_CHAT', `self:${seer}`);
    add(seer, 'NIGHT_SEER', 'wolves');
    add(voter, 'NIGHT_SEER');
    add(voter, 'NIGHT_WOLF_CHAT');
    add(seatOfRole(start.state, 'hunter'), 'NIGHT_HUNTER_SHOOT');
    add(wolf, undefined);
    add(seer, 'DAY_UNKNOWN');
    add(seer, 'NIGHT_UNKNOWN');
    const state = replay(events);
    const audit = structuredClone(events);
    for (const { seat: observer, role } of state.seats) {
      const view = project({ state, events, observer, pending: null });
      const pub = view.publicEvents.filter((event) => event.type === 'DEGRADED');
      const priv = view.privateEvents.filter((event) => event.type === 'DEGRADED');
      const expected = [
        ...(role === 'wolf' ? [team] : []),
        ...(observer === wolf ? [onlySelf] : []),
        ...(observer === seer ? [ownCheck] : []),
        ...(observer === voter ? ballots : []),
        ...(role === 'wolf' ? [limited] : []),
        ...(observer === wolf ? [ownBallot] : []),
      ];
      expect(pub.map((event) => event.seq)).toEqual([publicSignup]);
      expect(priv.map((event) => event.seq)).toEqual(expected);
      expect(priv.every((event) => event.visibleTo !== 'public')).toBe(true);
      const allowed = [...expected, publicSignup].sort((a, b) => a - b);
      expect(
        events
          .filter((event) => event.type === 'DEGRADED' && isVisibleTo(event, observer, state))
          .map((event) => event.seq),
      ).toEqual(allowed);
    }
    expect(events).toEqual(audit);
    expect(replay(events)).toEqual(state);
  });

  it('狼出局后仍能看队伍频道，不能看到其他狼的个人频道', () => {
    const death: GameEvent = {
      gameId: start.state.gameId,
      ts: 3,
      seq: start.events.length + 1,
      type: 'PLAYER_DIED',
      visibleTo: 'public',
      payload: { seat: wolf, cause: 'lynch' },
    };
    const teammate = seatOfAliveRole(replay([...start.events, death]), 'wolf');
    const fault: GameEvent = {
      gameId: start.state.gameId,
      ts: 4,
      seq: death.seq + 1,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: { seat: teammate, phase: 'NIGHT_WOLF_CHAT' },
    };
    const personal: GameEvent = { ...fault, seq: fault.seq + 1, visibleTo: `self:${teammate}` };
    const events = [...start.events, death, fault, personal];
    const view = project({ state: replay(events), events, observer: wolf, pending: null });
    expect(view.self.alive).toBe(false);
    expect(view.privateEvents.filter((event) => event.type === 'DEGRADED')).toEqual([
      { ...fault, visibleTo: 'wolves' },
    ]);
    expect(view.publicEvents.some((event) => event.type === 'DEGRADED')).toBe(false);
  });

  it('缺阶段的旧凭据先按公开原话恢复，只有座号的同席故障仍不公开', () => {
    const trace = sheriffSignupTrace();
    const day = skipSheriffElection(trace.state);
    const seat = currentSpeaker(day.state);
    if (seat === undefined) throw new Error('缺少白天发言席');
    const text = '我先过。';
    const turn = step(day.state, { type: 'SPEECH', seat, ts: 200, text });
    const speech = turn.events.find((event) => event.type === 'SPEECH');
    if (!speech) throw new Error('缺少白天发言记录');
    const old: GameEvent = {
      gameId: turn.state.gameId,
      ts: 201,
      seq: turn.state.seq + 1,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: { seat, reason: 'model-error', fallbackText: text },
    };
    const unknown: GameEvent = { ...old, seq: old.seq + 1, payload: { seat } };
    const prefix = [...trace.events, ...day.events, ...turn.events];
    const events = [...prefix, old, unknown];
    const state = replay(events);
    // 由本例已知的发言阶段和序号构造对照，不调用生产代码的旧记录恢复函数。
    const recovered = {
      ...old,
      payload: { ...old.payload, phase: 'DAY_SPEECH', speechSeq: speech.seq },
    };
    for (const observer of SEAT_IDS) {
      expect(isVisibleTo(old, observer, state)).toBe(false);
      const expected = expectedVisibleSeqs([...prefix, recovered, unknown], observer);
      expect(expected.publicSeqs).toContain(old.seq);
      expect(expected.publicSeqs).not.toContain(unknown.seq);
      const view = project({ state, events, observer, pending: null });
      expect(view.publicEvents.map((event) => event.seq)).toEqual(expected.publicSeqs);
      expect(view.privateEvents.map((event) => event.seq)).toEqual(expected.privateSeqs);
      expect(view.publicEvents.find((event) => event.seq === old.seq)).toEqual(recovered);
    }
    expect(old.payload).toEqual({ seat, reason: 'model-error', fallbackText: text });
  });

  it('无权读取的故障即使带有效原话序号，也不能在公共记录上留下来源暗示', () => {
    const trace = sheriffSignupTrace();
    const day = skipSheriffElection(trace.state);
    const seat = currentSpeaker(day.state);
    if (seat === undefined) throw new Error('缺少白天发言席');
    const text = '我先过。';
    const turn = step(day.state, { type: 'SPEECH', seat, ts: 200, text });
    const speech = turn.events.find((event) => event.type === 'SPEECH');
    if (!speech) throw new Error('缺少白天发言记录');
    const before = [...trace.events, ...day.events, ...turn.events];
    const fault: GameEvent = {
      gameId: turn.state.gameId,
      ts: 201,
      seq: turn.state.seq + 1,
      type: 'DEGRADED',
      visibleTo: 'server',
      payload: { seat, phase: 'DAY_SPEECH', speechSeq: speech.seq, fallbackText: text },
    };
    const events = [...before, fault];
    const state = replay(events);
    for (const observer of SEAT_IDS) {
      const params = { observer, pending: null };
      expect(project({ ...params, state, events })).toEqual(
        project({ ...params, state: turn.state, events: before }),
      );
    }
  });
});
