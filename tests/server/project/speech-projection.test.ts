import { describe, expect, it } from 'vitest';

import type { GameState } from '@shared/domain';

import { currentSpeaker, speechOrder } from '@engine/phases/day';
import {
  nextSheriffSpeaker,
  pendingSheriffVoters,
  pendingWithdrawals,
  sheriffOrderOptions,
} from '@engine/phases/sheriff';
import { pendingVoters } from '@engine/phases/vote';
import { step } from '@engine/step';

import { project } from '@server/project';

import {
  sheriffSignupTrace,
  signupSeats,
  skipLastWords,
  skipSheriffElection,
} from '../../fixtures/sheriff';

/**
 * C-264 / RFC-007 AC-22：SpeechContext 必须由 `project()` 从真实状态派生。
 *
 * 五个发言相位各走一条真实路径，并且整对象断言 `order` / `spoken` / `current` /
 * `afterCurrent` / `selfSpoken` / `sheriffFinalAfter` / `next` 七个字段。
 * 任何让 `speechContextOf` 恒返回 `undefined` 的改动都会让这个文件变红。
 */

type StepEvents = ReturnType<typeof step>['events'];

function drive(
  state: GameState,
  action: Parameters<typeof step>[1],
  events: StepEvents,
): GameState {
  const result = step(state, action);
  events.push(...result.events);
  return result.state;
}

/** 无警长路径：全员不上警 + 跳过首夜遗言 → `DAY_SPEECH`。 */
function toDaySpeech() {
  const trace = sheriffSignupTrace();
  const skipped = skipSheriffElection(trace.state);
  expect(skipped.state.phase).toBe('DAY_SPEECH');
  return { state: skipped.state, events: [...trace.events, ...skipped.events] };
}

/** 跳过 `DAY_SPEECH` 的全部轮转，停在 `DAY_VOTE`。 */
function toDayVote(state: GameState, events: StepEvents): GameState {
  let current = state;
  for (let guard = 0; guard < 20 && current.phase === 'DAY_SPEECH'; guard += 1) {
    const seat = currentSpeaker(current);
    if (seat === undefined) break;
    current = drive(current, { type: 'SPEECH_SKIP', ts: 300, seat }, events);
  }
  return current;
}

/** 无警长路径的白日 4:4 平票 → `DAY_PK_SPEECH`。 */
function toDayPkSpeech() {
  const start = toDaySpeech();
  const events: StepEvents = [...start.events];
  let state = toDayVote(start.state, events);
  expect(state.phase).toBe('DAY_VOTE');

  const alive = state.seats
    .filter((seat) => seat.alive)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
  const first = alive[0];
  const second = alive[1];
  if (first === undefined || second === undefined) throw new Error('夹具缺少两个存活席位');

  const voters = pendingVoters(state);
  for (let index = 0; index < voters.length; index += 1) {
    const voter = voters[index];
    if (voter === undefined) continue;
    state = drive(
      state,
      { type: 'VOTE', ts: 310, seat: voter, target: index % 2 === 0 ? first : second },
      events,
    );
  }

  expect(state.phase).toBe('DAY_PK_SPEECH');
  expect(state.runoff).toEqual([first, second]);
  return { state, events };
}

/** 从竞选开始 → 两名候选人发言 → 不退水 → 警下 2:2 平票 → `DAY_SHERIFF_PK`。 */
function toSheriffPkSpeech() {
  const trace = sheriffSignupTrace();
  const signed = signupSeats(trace.state, [2, 3]);
  const events: StepEvents = [...trace.events, ...signed.events];
  let state = signed.state;

  for (let guard = 0; guard < 20 && state.phase === 'DAY_SHERIFF_SPEECH'; guard += 1) {
    const seat = nextSheriffSpeaker(state);
    if (seat === undefined) break;
    state = drive(state, { type: 'SPEECH_SKIP', ts: 210, seat }, events);
  }
  for (let guard = 0; guard < 20 && state.phase === 'DAY_SHERIFF_WITHDRAW'; guard += 1) {
    const seat = pendingWithdrawals(state)[0];
    if (seat === undefined) break;
    state = drive(state, { type: 'SHERIFF_WITHDRAW', ts: 220, seat, withdraw: false }, events);
  }
  expect(state.phase).toBe('DAY_SHERIFF_VOTE');

  // 7 名警下：2 票给 2 号、2 票给 3 号、其余弃权 → 并列者 [2, 3]。
  const voters = pendingSheriffVoters(state);
  for (let index = 0; index < voters.length; index += 1) {
    const seat = voters[index];
    if (seat === undefined) continue;
    const target = index < 2 ? 2 : index < 4 ? 3 : 'abstain';
    state = drive(state, { type: 'SHERIFF_VOTE', ts: 230, seat, target }, events);
  }

  expect(state.phase).toBe('DAY_SHERIFF_PK');
  expect(state.sheriffRunoff).toEqual([2, 3]);
  return { state, events };
}

/** 选 2 号为警长（其余同上）→ 跳过遗言 → 定序 → 白天全员发言 → `DAY_SHERIFF_FINAL_SPEECH`。 */
function toSheriffFinalSpeech() {
  const trace = sheriffSignupTrace();
  const signed = signupSeats(trace.state, [2, 3]);
  const events: StepEvents = [...trace.events, ...signed.events];
  let state = signed.state;

  for (let guard = 0; guard < 20 && state.phase === 'DAY_SHERIFF_SPEECH'; guard += 1) {
    const seat = nextSheriffSpeaker(state);
    if (seat === undefined) break;
    state = drive(state, { type: 'SPEECH_SKIP', ts: 210, seat }, events);
  }
  for (let guard = 0; guard < 20 && state.phase === 'DAY_SHERIFF_WITHDRAW'; guard += 1) {
    const seat = pendingWithdrawals(state)[0];
    if (seat === undefined) break;
    state = drive(state, { type: 'SHERIFF_WITHDRAW', ts: 220, seat, withdraw: false }, events);
  }
  const voters = pendingSheriffVoters(state);
  for (const seat of voters) {
    state = drive(state, { type: 'SHERIFF_VOTE', ts: 230, seat, target: 2 }, events);
  }

  if (state.phase === 'DAY_LAST_WORDS') {
    const skipped = skipLastWords(state);
    state = skipped.state;
    events.push(...skipped.events);
  }
  expect(state.phase).toBe('DAY_SHERIFF_ORDER');

  const option = sheriffOrderOptions(state)[0];
  if (option === undefined) throw new Error('警长定序没有选项');
  state = drive(
    state,
    {
      type: 'SHERIFF_ORDER',
      ts: 240,
      seat: 2,
      startSeat: option.startSeat,
      direction: option.direction,
    },
    events,
  );
  expect(state.phase).toBe('DAY_SPEECH');

  const daySpeechState = state;
  const daySpeechEvents = [...events];
  for (let guard = 0; guard < 20 && state.phase === 'DAY_SPEECH'; guard += 1) {
    const seat = currentSpeaker(state);
    if (seat === undefined) break;
    state = drive(state, { type: 'SPEECH_SKIP', ts: 300, seat }, events);
  }
  expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
  return { state, events, daySpeechState, daySpeechEvents };
}

describe('RFC-007 AC-22 · SpeechContext 投影（经 project()）', () => {
  it('DAY_SPEECH：无警长时整轮顺序、当前发言人与去向', () => {
    const { state, events } = toDaySpeech();
    const order = speechOrder(state);
    expect(order).toHaveLength(8);
    const first = order[0];
    const second = order[1];
    if (first === undefined || second === undefined) throw new Error('夹具缺少发言席位');

    const before = project({ state, events, observer: first, pending: 'speak' });
    expect(before.speech).toEqual({
      order,
      spoken: [],
      current: first,
      afterCurrent: order.slice(1),
      selfSpoken: false,
      sheriffFinalAfter: false,
      next: 'DAY_VOTE',
    });
    // 非竞选、非发言 / 遗言 / 定序相位的新增可选字段按需缺省。
    expect(before.sheriff?.phase).toBeNull();
    expect(before.sheriffSeat).toBeNull();
    expect(before.badge).toBe('none');
    expect(before.sheriffOrderOptions).toBeUndefined();
    expect(before.lastWords).toBeUndefined();

    const eventsAfter = [...events];
    const spoke = step(state, { type: 'SPEECH', ts: 301, seat: first, text: '第一句' });
    eventsAfter.push(...spoke.events);

    const after = project({
      state: spoke.state,
      events: eventsAfter,
      observer: first,
      pending: 'speak',
    });
    expect(after.speech).toEqual({
      order,
      spoken: [first],
      current: second,
      afterCurrent: order.slice(2),
      selfSpoken: true,
      sheriffFinalAfter: false,
      next: 'DAY_VOTE',
    });
    const other = project({
      state: spoke.state,
      events: eventsAfter,
      observer: second,
      pending: 'speak',
    });
    expect(other.speech?.selfSpoken).toBe(false);
  });

  it('DAY_PK_SPEECH：只有并列者，next 是 DAY_VOTE_RUNOFF', () => {
    const { state, events } = toDayPkSpeech();
    const order = speechOrder(state);
    expect(order).toEqual([...(state.runoff ?? [])].sort((a, b) => a - b));
    expect(order).toHaveLength(2);
    const [first, second] = order;
    if (first === undefined || second === undefined) throw new Error('夹具缺少 PK 席位');

    const before = project({ state, events, observer: first, pending: 'speak' });
    expect(before.speech).toEqual({
      order,
      spoken: [],
      current: first,
      afterCurrent: [second],
      selfSpoken: false,
      sheriffFinalAfter: false,
      next: 'DAY_VOTE_RUNOFF',
    });

    const skipped = step(state, { type: 'SPEECH_SKIP', ts: 320, seat: first });
    expect(skipped.state.phase).toBe('DAY_PK_SPEECH');
    const after = project({
      state: skipped.state,
      events: [...events, ...skipped.events],
      observer: first,
      pending: 'speak',
    });
    expect(after.speech).toEqual({
      order,
      spoken: [first],
      current: second,
      afterCurrent: [],
      selfSpoken: true,
      sheriffFinalAfter: false,
      next: 'DAY_VOTE_RUNOFF',
    });
  });

  it('DAY_SHERIFF_SPEECH：候选人顺序，next 是 DAY_SHERIFF_WITHDRAW', () => {
    const trace = sheriffSignupTrace();
    const signed = signupSeats(trace.state, [2, 3]);
    const events = [...trace.events, ...signed.events];
    expect(signed.state.phase).toBe('DAY_SHERIFF_SPEECH');

    const before = project({
      state: signed.state,
      events,
      observer: 2,
      pending: 'sheriff-speech',
    });
    expect(before.speech).toEqual({
      order: [2, 3],
      spoken: [],
      current: 2,
      afterCurrent: [3],
      selfSpoken: false,
      sheriffFinalAfter: false,
      next: 'DAY_SHERIFF_WITHDRAW',
    });
    expect(before.legalTargets).toEqual([]);

    const skipped = step(signed.state, { type: 'SPEECH_SKIP', ts: 330, seat: 2 });
    expect(skipped.state.phase).toBe('DAY_SHERIFF_SPEECH');
    const after = project({
      state: skipped.state,
      events: [...events, ...skipped.events],
      observer: 2,
      pending: 'sheriff-speech',
    });
    expect(after.speech).toEqual({
      order: [2, 3],
      spoken: [2],
      current: 3,
      afterCurrent: [],
      selfSpoken: true,
      sheriffFinalAfter: false,
      next: 'DAY_SHERIFF_WITHDRAW',
    });
  });

  it('DAY_SHERIFF_PK：平票者按座位排序，next 是 DAY_SHERIFF_RUNOFF', () => {
    const { state, events } = toSheriffPkSpeech();
    const order = speechOrder(state);
    expect(order).toEqual([2, 3]);

    const before = project({
      state,
      events,
      observer: 2,
      pending: 'sheriff-pk',
    });
    expect(before.speech).toEqual({
      order,
      spoken: [],
      current: 2,
      afterCurrent: [3],
      selfSpoken: false,
      sheriffFinalAfter: false,
      next: 'DAY_SHERIFF_RUNOFF',
    });
    expect(before.legalTargets).toEqual([]);

    const skipped = step(state, { type: 'SPEECH_SKIP', ts: 340, seat: 2 });
    expect(skipped.state.phase).toBe('DAY_SHERIFF_PK');
    const after = project({
      state: skipped.state,
      events: [...events, ...skipped.events],
      observer: 2,
      pending: 'sheriff-pk',
    });
    expect(after.speech).toEqual({
      order,
      spoken: [2],
      current: 3,
      afterCurrent: [],
      selfSpoken: true,
      sheriffFinalAfter: false,
      next: 'DAY_SHERIFF_RUNOFF',
    });
  });

  it('DAY_SHERIFF_FINAL_SPEECH：只有警长；有警长的 DAY_SPEECH 先进归票', () => {
    const { state, events, daySpeechState, daySpeechEvents } = toSheriffFinalSpeech();

    const atDaySpeech = project({
      state: daySpeechState,
      events: daySpeechEvents,
      observer: 1,
      pending: 'speak',
    });
    expect(atDaySpeech.speech?.sheriffFinalAfter).toBe(true);
    expect(atDaySpeech.speech?.next).toBe('DAY_SHERIFF_FINAL_SPEECH');

    const before = project({
      state,
      events,
      observer: 2,
      pending: 'sheriff-final-speech',
    });
    expect(before.speech).toEqual({
      order: [2],
      spoken: [],
      current: 2,
      afterCurrent: [],
      selfSpoken: false,
      sheriffFinalAfter: false,
      next: 'DAY_VOTE',
    });
    expect(before.legalTargets).toEqual([]);

    const spoke = step(state, { type: 'SPEECH', ts: 350, seat: 2, text: '警长归票' });
    expect(spoke.state.phase).toBe('DAY_VOTE');
    expect(spoke.state.sheriffFinalSpeechDone).toBe(true);
    const after = project({
      state: spoke.state,
      events: [...events, ...spoke.events],
      observer: 2,
      pending: 'vote',
    });
    expect(after.speech).toBeUndefined();
  });

  it('无指向的 sheriff 决策点不给 legalTargets', () => {
    const trace = sheriffSignupTrace();
    const decisions = [
      'sheriff-signup',
      'sheriff-speech',
      'sheriff-withdraw',
      'sheriff-pk',
      'sheriff-final-speech',
    ] as const;
    for (const pending of decisions) {
      const ctx = project({
        state: trace.state,
        events: trace.events,
        observer: 1,
        pending,
      });
      expect(ctx.legalTargets).toEqual([]);
    }
  });
});
