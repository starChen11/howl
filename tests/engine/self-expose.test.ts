import { describe, expect, it } from 'vitest';

import type { SeatId } from '@shared/domain';

import { step } from '@engine/step';
import { checkWin } from '@engine/win';

import { reachDay, speakAll } from '../fixtures/day';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';

/**
 * AC-10 ~ AC-13：狼人自曝（RFC-005 §2.3，RUL-4「用一天换一夜」）。
 *
 * 三个断言对象要分清：
 * 1. 事件：`SELF_EXPOSE` 是公开的；
 * 2. 相位：直接进入 `NIGHT_WOLF_CHAT`（不是 `NIGHT_WOLVES`——否则跳过狼队协商）；
 * 3. 后果：当天不再有任何投票事件。
 */

describe('AC-10 · 自曝后当日终止并进入夜聊', () => {
  it('在 DAY_SPEECH 自曝：公开事件 + 相位进 NIGHT_WOLF_CHAT', () => {
    const day = reachDay();
    const wolf = day.state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    const { events, state } = step(day.state, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    const exposed = events.find((event) => event.type === 'SELF_EXPOSE');
    expect(exposed?.visibleTo).toBe('public');
    expect(exposed?.payload).toEqual({ seat: wolf });
    expect(state.phase).toBe('NIGHT_WOLF_CHAT');
  });

  it('在 DAY_VOTE 自曝同样成立（不要求轮到该 wolf 发言）', () => {
    const day = reachDay();
    const voting = speakAll(day.state);
    expect(voting.phase).toBe('DAY_VOTE');

    const wolf = voting.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    const { state } = step(voting, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    expect(state.phase).toBe('NIGHT_WOLF_CHAT');
  });
});

describe('AC-11 · 自曝之后当天不再有投票', () => {
  it('自曝产出的事件里没有 VOTE_CAST / VOTE_REVEALED', () => {
    const day = reachDay();
    const wolf = day.state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    const { events } = step(day.state, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    expect(events.some((event) => event.type === 'VOTE_CAST')).toBe(false);
    expect(events.some((event) => event.type === 'VOTE_REVEALED')).toBe(false);
  });

  it('自曝前已产生的发言事件保留（它们是已发生的公开事实）', () => {
    const day = reachDay();
    const speaking = day.state;
    const first = speaking.speech?.startSeat;
    if (first === undefined) throw new Error('没有发言起点');

    const afterSpeech = step(speaking, {
      type: 'SPEECH',
      ts: 10,
      seat: first,
      text: '我发言完了',
    }).state;

    const wolf = afterSpeech.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    const { state } = step(afterSpeech, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    // 已说过的发言仍记在状态里
    expect(state.speech?.spoken).toContain(first);
  });
});

describe('AC-11 · 自曝取消当日投票：已投出的票不得带到下一夜（评审 B2）', () => {
  it('投票阶段先投出几票，再自曝 → 入夜后票箱为空', () => {
    const day = reachDay();
    const voting = speakAll(day.state);
    expect(voting.phase).toBe('DAY_VOTE');

    const alive = voting.seats.filter((seat) => seat.alive).map((seat) => seat.seat);
    const wolf = voting.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    // 投出两票（不投给 wolf 自己，避免干扰）
    const target = alive.find((seat) => seat !== wolf) as number;
    let current = voting;
    for (const seat of alive.slice(0, 2)) {
      current = step(current, { type: 'VOTE', ts: 21, seat, target: target as never }).state;
    }
    expect(current.votes?.length).toBeGreaterThan(0);

    const { state } = step(current, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    expect(state.phase).toBe('NIGHT_WOLF_CHAT');
    expect(state.votes).toBeUndefined();
  });
});

describe('AC-12 · 非狼与已出局狼都不能自曝', () => {
  it('好人提交 → NOT_A_WOLF', () => {
    const day = reachDay();
    const good = day.state.seats.find((seat) => seat.alive && seat.role !== 'wolf')?.seat;
    if (good === undefined) throw new Error('没有好人');

    const { events } = step(day.state, { type: 'SELF_EXPOSE', ts: 50, seat: good });

    expect(events[0]?.payload).toEqual(expect.objectContaining({ code: 'NOT_A_WOLF' }));
  });

  it('已出局的 wolf 提交 → NOT_ALIVE', () => {
    const day = reachDay();
    const wolves = day.state.seats.filter((seat) => seat.role === 'wolf').map((seat) => seat.seat);
    const deadWolf = wolves[0];
    if (deadWolf === undefined) throw new Error('没有 wolf');

    const rigged = {
      ...day.state,
      seats: day.state.seats.map((seat) =>
        seat.seat === deadWolf ? { ...seat, alive: false } : seat,
      ),
    };

    const { events } = step(rigged, { type: 'SELF_EXPOSE', ts: 50, seat: deadWolf });

    expect(events[0]?.payload).toEqual(expect.objectContaining({ code: 'NOT_ALIVE' }));
  });
});

describe('AC-13 · 自曝立即出局', () => {
  it('自曝者从存活席位中移除', () => {
    const day = reachDay();
    const wolf = day.state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');

    const before = day.state.seats.filter((seat) => seat.alive).length;
    const { state, events } = step(day.state, { type: 'SELF_EXPOSE', ts: 50, seat: wolf });

    expect(state.seats.filter((seat) => seat.alive).length).toBe(before - 1);
    expect(state.seats.find((seat) => seat.seat === wolf)?.alive).toBe(false);
    expect(events.some((event) => event.type === 'PLAYER_DIED')).toBe(true);
  });
});

describe('AC-13 · 自曝触发胜负（N-R3-1）', () => {
  it('最后一只狼自曝 → checkWin 判好人胜，GAME_ENDED 且 FINISHED', () => {
    // 屠边：只留 1 狼 + 1 神 + 1 民。自曝前未分胜负；最后一只狼出局即 good / all-wolves-dead。
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side', {
      deadSeats: [2, 3, 5, 6, 8, 9],
    });
    expect(checkWin(state)).toBeNull();

    const { state: after, events } = step(state, { type: 'SELF_EXPOSE', ts: 50, seat: 1 });

    expect(events.map((event) => event.type)).toEqual(['SELF_EXPOSE', 'PLAYER_DIED', 'GAME_ENDED']);
    const died = events.find((event) => event.type === 'PLAYER_DIED');
    expect(died?.payload).toEqual({ seat: 1, cause: 'self-expose' });
    const ended = events.find((event) => event.type === 'GAME_ENDED');
    expect(ended?.payload).toEqual({ result: 'good', condition: 'all-wolves-dead' });
    expect(after.phase).toBe('FINISHED');
  });
});

describe('AC-10 / RFC-020 · PK 发言阶段允许自曝', () => {
  it('DAY_PK_SPEECH 的存活狼自曝 → 当日结束进入 NIGHT_WOLF_CHAT', () => {
    const day = reachDay();
    const voting = speakAll(day.state);
    expect(voting.phase).toBe('DAY_VOTE');
    const alive = voting.seats.filter((seat) => seat.alive).map((seat) => seat.seat);
    const [a, b] = alive as [SeatId, SeatId];

    let current = voting;
    for (const [index, seat] of alive.entries()) {
      current = step(current, {
        type: 'VOTE',
        ts: 20,
        seat,
        target: index % 2 === 0 ? a : b,
      }).state;
    }
    expect(current.phase).toBe('DAY_PK_SPEECH');

    const wolf = current.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf === undefined) throw new Error('没有存活的 wolf');
    const { state, events } = step(current, { type: 'SELF_EXPOSE', ts: 21, seat: wolf });

    expect(events[0]?.type).toBe('SELF_EXPOSE');
    expect(state.phase).toBe('NIGHT_WOLF_CHAT');
  });
});
