import { describe, expect, it } from 'vitest';

import type { Action } from '@shared/actions';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import { isVisibleTo } from '@shared/visibility';

import { replay } from '@engine/replay';
import { step } from '@engine/step';

import { project } from '@server/project';

import { nightStart, nightTrace, roleSeat } from '../fixtures/night';
import { sheriffSignupTrace, skipSheriffElection } from '../fixtures/sheriff';

/**
 * RUL-13 / RFC-017 AC-6：狼队投票只对狼可见。
 *
 * 好人不仅看不到票型，连「现在在投狼票」都不该知道。
 */

describe('RUL-13 · 狼队投票的可见性', () => {
  it('WOLF_VOTE_* 只对狼可见；好人的投影里没有狼队投票信息', () => {
    const state = nightStart();
    const wolf = roleSeat(state, 'wolf');
    const villager = state.seats.find((seat) => seat.alive && seat.role === 'villager')?.seat;
    if (villager === undefined) throw new Error('夹具缺少村民');

    const cast = {
      gameId: state.gameId,
      seq: 1,
      ts: 0,
      type: 'WOLF_VOTE_CAST',
      visibleTo: 'wolves',
      payload: { seat: wolf, target: villager },
    } as never;

    expect(isVisibleTo(cast, wolf, state)).toBe(true);
    expect(isVisibleTo(cast, villager, state)).toBe(false);

    // 好人即使拿到狼票的投影也没有任何开票状态
    const goodView = project({
      state,
      events: [],
      observer: villager,
      pending: null,
    });
    expect(goodView.privateEvents.some((event) => event.type.startsWith('WOLF_VOTE'))).toBe(false);
    expect(goodView.wolfVoteOpen).toBeUndefined();
    expect(goodView.wolfCandidates).toBeUndefined();
  });

  it('狼队投票的候选不含狼与死人；重投只含并列者', () => {
    const state = nightStart();
    const wolf = roleSeat(state, 'wolf');

    const open = project({ state, events: [], observer: wolf, pending: 'wolf-vote' });
    const targets = state.seats.filter((seat) => seat.alive && seat.role !== 'wolf');
    expect(targets.length).toBeGreaterThan(0);
    expect(open.wolfCandidates).toEqual(targets.map((seat) => seat.seat));
    expect(open.legalTargets).toEqual(open.wolfCandidates);
    for (const candidate of open.wolfCandidates ?? []) {
      const seat = state.seats.find((entry) => entry.seat === candidate);
      expect(seat?.alive).toBe(true);
      expect(seat?.role).not.toBe('wolf');
    }

    const runoffState = {
      ...state,
      phase: 'NIGHT_WOLF_RUNOFF' as const,
      wolfRunoff: [2, 3] as never,
    };
    expect(open.wolfVoteOpen).toBe(true);

    const runoff = project({
      state: runoffState,
      events: [],
      observer: wolf,
      pending: 'wolf-runoff',
    });
    expect(runoff.wolfCandidates).toEqual([2, 3]);
  });

  it('AC-20 · 2 号自曝后仍能查狼队历史，只有 3、8 号能在次夜首轮与重投选人', () => {
    // 固定发牌：2、3、8 是狼，6 首夜出局。期望名单独立于投影与待测候选计算。
    const signup = sheriffSignupTrace({ seed: 20_261_117, killTarget: 6 });
    const day = skipSheriffElection(signup.state);
    const events = [...signup.events, ...day.events];
    let state = day.state;
    expect(state.phase).toBe('DAY_SPEECH');
    expect(state.seats.filter((seat) => seat.role === 'wolf').map((seat) => seat.seat)).toEqual([
      2, 3, 8,
    ]);

    function act(action: Action) {
      const result = step(state, action);
      expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
      state = result.state;
      events.push(...result.events);
    }

    function check(
      phase: 'NIGHT_WOLF_CHAT' | 'NIGHT_WOLVES' | 'NIGHT_WOLF_RUNOFF',
      candidates: SeatId[],
    ) {
      expect(state.phase).toBe(phase);
      expect(replay(events)).toEqual(state);
      expect(state.seats.filter((seat) => !seat.alive).map((seat) => seat.seat)).toEqual([2, 6]);
      const team = events.filter((event) => event.type.startsWith('WOLF_'));
      expect(team.every((event) => event.visibleTo === 'wolves')).toBe(true);
      expect(team.some((event) => event.type === 'WOLF_CHAT_POSTED' && event.payload.text)).toBe(
        true,
      );
      if (phase === 'NIGHT_WOLF_RUNOFF') {
        expect(team.some((event) => event.type === 'WOLF_VOTE_REVEALED')).toBe(true);
      }
      const ballot =
        phase === 'NIGHT_WOLVES'
          ? 'wolf-vote'
          : phase === 'NIGHT_WOLF_RUNOFF'
            ? 'wolf-runoff'
            : null;
      for (const observer of SEAT_IDS) {
        const eligible = observer === 3 || observer === 8;
        const pending = eligible ? ballot : null;
        const view = project({ state, events, observer, pending });
        const label = `${phase} / ${observer} 号`;
        expect(
          view.publicEvents.some((event) => event.type.startsWith('WOLF_')),
          label,
        ).toBe(false);
        expect(
          view.privateEvents.filter((event) => event.type.startsWith('WOLF_')),
          label,
        ).toEqual(eligible || observer === 2 ? team : []);
        expect(view.legalTargets, label).toEqual(pending === null ? [] : candidates);
        if (eligible) {
          expect(view.wolfVoteOpen, label).toBe(ballot !== null);
          expect(view.wolfCandidates, label).toEqual(candidates);
        } else {
          expect(view, label).not.toHaveProperty('wolfVoteOpen');
          expect(view, label).not.toHaveProperty('wolfCandidates');
        }
      }
    }

    act({ type: 'SELF_EXPOSE', ts: 300, seat: 2 });
    act({ type: 'WOLF_CHAT', ts: 301, seat: 3, text: '先看 1 号。' });
    check('NIGHT_WOLF_CHAT', [1, 4, 5, 7, 9]);
    act({ type: 'WOLF_READY', ts: 302, seat: 3 });
    act({ type: 'WOLF_READY', ts: 303, seat: 8 });
    check('NIGHT_WOLVES', [1, 4, 5, 7, 9]);
    act({ type: 'WOLF_VOTE', ts: 304, seat: 3, target: 1 });
    act({ type: 'WOLF_VOTE', ts: 305, seat: 8, target: 4 });
    check('NIGHT_WOLF_RUNOFF', [1, 4]);
  });

  it('WOLF_VOTE_CONFIRMED 的投影矩阵：狼可见，好人 / 死者不可见', () => {
    const trace = nightTrace();
    const pack = trace.state.seats
      .filter((seat) => seat.alive && seat.role === 'wolf')
      .map((seat) => seat.seat);
    const voter = pack[0];
    const villager = trace.state.seats.find((seat) => seat.alive && seat.role === 'villager')?.seat;
    if (voter === undefined || villager === undefined) throw new Error('夹具不完整');

    const target = trace.state.seats.find(
      (seat) => seat.alive && seat.role !== 'wolf' && seat.seat !== villager,
    )?.seat;
    if (target === undefined) throw new Error('夹具缺少第二个好人');

    const tentative = step(trace.state, {
      type: 'WOLF_VOTE',
      ts: 1,
      seat: voter,
      target,
      confirmed: false,
    });
    const confirmed = step(tentative.state, {
      type: 'WOLF_VOTE_CONFIRM',
      ts: 2,
      seat: voter,
    });
    const events = [...trace.events, ...tentative.events, ...confirmed.events];
    const event = confirmed.events.find((candidate) => candidate.type === 'WOLF_VOTE_CONFIRMED');
    if (event === undefined) throw new Error('确认动作没有产出 WOLF_VOTE_CONFIRMED');

    for (const wolf of pack) {
      const view = project({
        state: confirmed.state,
        events,
        observer: wolf,
        pending: 'wolf-vote',
      });
      expect(view.privateEvents.some((entry) => entry.type === 'WOLF_VOTE_CONFIRMED')).toBe(true);
    }

    const goodView = project({
      state: confirmed.state,
      events,
      observer: villager,
      pending: 'wolf-vote',
    });
    expect(
      [...goodView.publicEvents, ...goodView.privateEvents].some(
        (entry) => entry.type === 'WOLF_VOTE_CONFIRMED',
      ),
    ).toBe(false);

    const deadState = {
      ...confirmed.state,
      seats: confirmed.state.seats.map((seat) =>
        seat.seat === villager ? { ...seat, alive: false, diedSeq: confirmed.state.seq + 1 } : seat,
      ),
    };
    expect(isVisibleTo(event, villager, deadState)).toBe(false);
  });
});
