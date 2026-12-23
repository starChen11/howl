import type { GameViewResponse } from '@client/api';
import { currentSpeaker } from '@engine/phases/day';
import { nextSheriffSpeaker, pendingWithdrawals } from '@engine/phases/sheriff';
import { step } from '@engine/step';
import { project } from '@server/project';
import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';

import { sheriffSignupTrace, signupSeats, skipSheriffElection } from './sheriff';

/** 从真实首夜走到两轮投票。只把每一步本人有权看到的内容交给页面。 */
export function ballotRounds(sheriff: boolean, voteLast = false) {
  const seed = 13;
  const start = sheriffSignupTrace(sheriff ? { seed } : { seed, killTarget: 4 });
  const entry = sheriff
    ? signupSeats(start.state, [2, 5, 6, 7, 8, 9])
    : skipSheriffElection(start.state, { skipLastWords: true });
  const events = [...start.events, ...entry.events];
  let state = entry.state;
  let ts = 400;

  function submit(action: Action) {
    const result = step(state, action);
    if (result.events.some((event) => event.type === 'REJECTED')) {
      throw new Error(state.phase + ' 拒绝了 ' + action.type);
    }
    state = result.state;
    events.push(...result.events);
  }

  function snapshot(observer: SeatId = 1): GameViewResponse {
    const voting =
      (state.phase === 'DAY_VOTE' || state.phase === 'DAY_VOTE_RUNOFF') &&
      state.seats.some((s) => s.seat === observer && s.alive);
    return {
      seed,
      version: state.seq,
      view: project({ state, events, observer, pending: voting ? 'vote' : null }),
      ai: { mode: 'scripted', model: null },
    };
  }

  function speak() {
    for (let i = 0; i < 9; i++) {
      if (
        !['DAY_SPEECH', 'DAY_PK_SPEECH', 'DAY_SHERIFF_SPEECH', 'DAY_SHERIFF_PK'].includes(
          state.phase,
        )
      )
        break;
      const seat = sheriff ? nextSheriffSpeaker(state) : currentSpeaker(state);
      if (seat === undefined) throw new Error('发言顺序不完整');
      submit(
        seat < 5
          ? { type: 'SPEECH_SKIP', seat, ts: ts++ }
          : { type: 'SPEECH', seat, ts: ts++, text: seat + '号发言。' },
      );
    }
  }

  const startSpeech = snapshot();
  speak();
  for (let i = 0; i < 9 && state.phase === 'DAY_SHERIFF_WITHDRAW'; i++) {
    const seat = pendingWithdrawals(state)[0];
    if (seat === undefined) throw new Error('缺少退水决定');
    submit({ type: 'SHERIFF_WITHDRAW', seat, withdraw: seat === 6, ts: ts++ });
  }
  const type = sheriff ? 'SHERIFF_VOTE' : 'VOTE';
  function otherVotes() {
    const voters: SeatId[] = sheriff ? [1, 3, 4] : snapshot().view.aliveSeats;
    for (const seat of voters) {
      if (seat === 1) continue;
      const target = seat === 3 ? (voteLast ? 5 : 8) : 'abstain';
      submit({ type, seat, target, ts: ts++ });
    }
  }
  if (voteLast) otherVotes();
  const initial = snapshot();
  const other = snapshot(sheriff ? 6 : 4);
  // 从同一份首投前状态尝试客户端实际发出的票，包含误发弃权的路径。
  const beforeVote = state;
  const priorEvents = [...events];
  function cast(target: SeatId | 'abstain'): GameViewResponse {
    const result = step(beforeVote, { type, seat: 1, target, ts: beforeVote.seq + 1 });
    if (result.events.some((event) => event.type === 'REJECTED')) throw new Error('首投被拒绝');
    return {
      ...initial,
      version: result.state.seq,
      view: project({
        state: result.state,
        events: [...priorEvents, ...result.events],
        observer: 1,
        pending: null,
      }),
    };
  }
  submit({ type, seat: 1, target: voteLast ? 8 : 5, ts: ts++ });
  const receipt = snapshot();
  const neighbor = snapshot(3);
  if (!voteLast) otherVotes();
  const pk = snapshot();
  speak();
  const runoff = snapshot();
  submit({ type, seat: 1, target: 8, ts: ts++ });
  const confirmed = snapshot();
  return {
    gameId: state.gameId,
    cast,
    startSpeech,
    initial,
    other,
    receipt,
    neighbor,
    pk,
    runoff,
    confirmed,
  };
}
