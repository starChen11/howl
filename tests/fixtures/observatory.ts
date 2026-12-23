import type { GameViewResponse } from '@client/api';
import { currentSpeaker } from '@engine/phases/day';
import { step } from '@engine/step';
import { project } from '@server/project';
import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';

import { sheriffSignupTrace, signupSeats, skipLastWords } from './sheriff';

const SHORT = '2 号，你说信我，为什么又把票给了 8 号？';
const LONG = (SHORT + '请先听大家说完，再考虑把票投给谁。').repeat(8).slice(0, 300);
const LINES: Partial<Record<SeatId, string>> = {
  1: '我想再听听 2 号的理由。',
  2: '我当时确实更相信 8 号。',
  3: '先听警长怎么说。',
  4: '那就等最后一轮发言。',
};

/** 和换肤前的样板同局面。首夜 5 号出局，4 号最后发言再归票，1 号待投。 */
export function observatoryRound(seed: number, long: boolean) {
  const trace = sheriffSignupTrace({ seed, killTarget: 5 });
  const sign = signupSeats(trace.state, [4]);
  let state = sign.state;
  const events = [...trace.events, ...sign.events];
  function act(action: Action) {
    const result = step(state, action);
    if (result.events.some((event) => event.type === 'REJECTED'))
      throw new Error(state.phase + ' 拒绝了 ' + action.type);
    state = result.state;
    events.push(...result.events);
  }

  function snapshot(pending: 'vote' | null): GameViewResponse {
    return {
      seed,
      version: state.seq,
      ai: { mode: 'scripted', model: null },
      timer: { phase: state.phase, totalSeconds: 120, remainingSeconds: 120 },
      view: project({ state, events, observer: 1, pending }),
    };
  }

  act({ type: 'SPEECH', seat: 4, text: '我来带队，听完一轮再归票。', ts: 110 });
  act({ type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
  const day = skipLastWords(state);
  state = day.state;
  events.push(...day.events);
  act({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: 190 });
  for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i++) {
    const seat = currentSpeaker(state);
    if (seat === undefined) throw new Error('缺少当日发言人');
    act({ type: 'SPEECH', seat, text: LINES[seat] ?? seat + ' 号发言，先听下一位。', ts: 200 + i });
  }
  const before = snapshot(null);
  const text = long ? LONG : SHORT;
  act({ type: 'SPEECH', seat: 4, text, ts: 300 });
  const vote = snapshot('vote');
  const id = vote.view.publicEvents.filter((event) => event.type === 'SPEECH').at(-1)?.seq;
  if (
    before.view.phase !== 'DAY_SHERIFF_FINAL_SPEECH' ||
    vote.view.phase !== 'DAY_VOTE' ||
    id === undefined ||
    id <= before.version
  )
    throw new Error('归票未进入放逐表决');
  function cast(action: Action) {
    act(action);
    return snapshot(null);
  }
  return { gameId: state.gameId, before, vote, id, text, cast };
}
