import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameViewResponse, SubmitResult } from '@client/api';
import { currentSpeaker } from '@engine/phases/day';
import { step } from '@engine/step';
import { project } from '@server/project';
import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';
import { nightTrace } from '../fixtures/night';
import { lobbyState, startActionOf } from '../fixtures/states';
import { skipSheriffElection } from '../fixtures/sheriff';
import { closeResults, deferred, poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
function selected(seat: number) {
  expect(screen.getByText('当前选择：' + seat + ' 号（未确认）')).toBeTruthy();
  expect(button('选 ' + seat + ' 号').getAttribute('aria-pressed')).toBe('true');
  expect(button('确认').hasAttribute('disabled')).toBe(false);
}
function locked() {
  const actions = screen.queryAllByRole('button', { name: /^选 \d+ 号$|^确认$/ });
  expect(actions.filter((b) => !b.hasAttribute('disabled'))).toHaveLength(0);
}

/** 1、7、8 号为狼。只用引擎生成的票据，投影和请求走不同路径，方便交错两者。 */
function wolves() {
  const start = nightTrace(13);
  const { events } = start;
  let state = start.state;
  function play(action: Action) {
    const result = step(state, action);
    expect(result.events.some((e) => e.type === 'REJECTED')).toBe(false);
    state = result.state;
    events.push(...result.events);
  }
  function vote(seat: SeatId, target: SeatId, confirmed = true) {
    play({ type: 'WOLF_VOTE', seat, target, confirmed, ts: state.seq + 1 });
  }
  function snapshot(remainingSeconds = 20): GameViewResponse {
    const runoff = state.phase === 'NIGHT_WOLF_RUNOFF';
    const done = state.wolfVotes?.some((v) => v.seat === 1 && v.confirmed);
    const pending = done ? null : runoff ? 'wolf-runoff' : 'wolf-vote';
    return {
      version: state.seq,
      view: project({ state, events, pending, observer: 1 }),
      timer: { phase: state.phase, remainingSeconds, totalSeconds: 20 },
    };
  }
  function nextNight() {
    vote(7, 2);
    vote(8, 3);
    play({ type: 'SEER_CHECK', seat: 3, target: 1, ts: 80 });
    play({ type: 'WITCH_ACT', seat: 4, potion: 'heal', target: 2, ts: 81 });
    const day = skipSheriffElection(state);
    state = day.state;
    events.push(...day.events);
    for (let i = 0; i < 9; i++) {
      const seat = currentSpeaker(state);
      if (seat === undefined) throw Error('缺少白天发言席位');
      play({ type: 'SPEECH_SKIP', seat, ts: 110 + i });
    }
    for (const { seat } of state.seats) play({ type: 'VOTE', seat, target: 'abstain', ts: 130 });
    for (const seat of [1, 7, 8] as const) play({ type: 'WOLF_READY', seat, ts: 140 });
    expect(state.phase).toBe('NIGHT_WOLVES');
    expect(state.day).toBe(2);
    expect(state.wolfVotes ?? []).toEqual([]);
  }
  return {
    gameId: state.gameId,
    snapshot,
    vote,
    nextNight,
    autoConfirm: () => play({ type: 'WOLF_VOTE_CONFIRM', seat: 1, ts: state.seq + 1 }),
    tie() {
      vote(7, 3);
      vote(8, 4);
      expect(state.phase).toBe('NIGHT_WOLF_RUNOFF');
      expect(state.wolfVotes).toContainEqual({ seat: 1, target: 2, confirmed: false });
    },
  };
}

it('改选 3 号遇到队友抢先投票，按重新读取的 2 号确认，只提交显示的号码', async () => {
  const table = wolves();
  const { client } = await tableAt(table.gameId, table.snapshot());
  table.vote(1, 2, false);
  client.game.mockResolvedValue(table.snapshot());
  click('选 2 号');
  await poll(0);
  selected(2);
  expect(screen.getByRole('banner').textContent).toContain('狼票待确认');
  table.vote(7, 3);
  const current = table.snapshot();
  client.game.mockResolvedValue(current);
  client.submit.mockResolvedValueOnce({
    ok: false,
    error: { error: 'VERSION_MISMATCH', message: '版本不匹配', version: current.version },
  });
  fireEvent.click(button('选 3 号'), { detail: 1 });
  await poll(0);
  expect(screen.getByRole('alert').textContent).toContain('版本不匹配');
  selected(2);
  fireEvent.click(button('确认'), { detail: 2 });
  await poll(0);
  expect(client.submit).toHaveBeenCalledTimes(2);
  fireEvent.click(button('确认'), { detail: 1 });
  await poll(0);
  expect(client.submit.mock.calls.map(([, body]) => body.action)).toMatchObject([
    { type: 'WOLF_VOTE', target: 2, confirmed: false },
    { type: 'WOLF_VOTE', target: 3, confirmed: false },
    { type: 'WOLF_VOTE', target: 2, confirmed: true },
  ]);
  expect(client.submit.mock.calls[2]?.[1].expectedVersion).toBe(current.version);
});

it.each([false, true])(
  '首轮自动确认 %s，重投只继承并列者的未确认意向，可以再改选',
  async (auto) => {
    const table = wolves();
    const { client } = await tableAt(table.gameId, table.snapshot());
    table.vote(1, 2, false);
    client.game.mockResolvedValue(table.snapshot());
    click('选 2 号');
    await poll(0);
    if (auto) table.autoConfirm();
    else {
      table.vote(1, 2);
      client.game.mockResolvedValue(table.snapshot());
      click('确认');
      await poll(0);
    }
    table.tie();
    client.game.mockResolvedValue(table.snapshot());
    await poll();
    selected(2);
    expect(screen.getByText('已确认 0/3 票')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '选 5 号' })).toBeNull();
    expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
    table.vote(1, 4, false);
    client.game.mockResolvedValue(table.snapshot());
    click('选 4 号');
    await poll(0);
    selected(4);
    table.vote(1, 4);
    client.game.mockResolvedValue(table.snapshot());
    click('确认');
    await poll(0);
    expect(client.submit.mock.calls.at(-1)?.[1].action).toMatchObject({
      target: 4,
      confirmed: true,
    });
    expect(screen.getByText(/你已确认投 4 号/)).toBeTruthy();
    locked();
  },
);

it.each([false, true])('首投最后一票进入重投，继承 2 号后主动确认（自动结算 %s）', async (auto) => {
  const table = wolves();
  table.vote(1, 2, false);
  table.vote(7, 3);
  table.vote(8, 4);
  const { client } = await tableAt(table.gameId, table.snapshot());
  if (auto) table.autoConfirm();
  else table.vote(1, 2);
  const runoff = table.snapshot();
  client.game.mockResolvedValue(runoff);
  if (!auto) fireEvent.click(button('确认'), { detail: 1 });
  await poll();
  selected(2);
  if (!auto) fireEvent.click(button('确认'), { detail: 2 });
  expect(client.submit).toHaveBeenCalledTimes(auto ? 0 : 1);
  fireEvent.click(button('确认'), { detail: 1 });
  await poll(0);
  expect(client.submit).toHaveBeenCalledTimes(auto ? 1 : 2);
  expect(client.submit.mock.calls.at(-1)?.[1]).toMatchObject({
    expectedVersion: runoff.version,
    action: { type: 'WOLF_VOTE', target: 2, confirmed: true },
  });
});

it('服务端自动确认 2 号，平安夜后全员弃权，下一夜不会替本人暂选仍存活的 2 号', async () => {
  const table = wolves();
  const { client } = await tableAt(table.gameId, table.snapshot());
  table.vote(1, 2, false);
  client.game.mockResolvedValue(table.snapshot());
  click('选 2 号');
  await poll(0);
  table.autoConfirm();
  table.nextNight();
  client.game.mockResolvedValue(table.snapshot());
  await poll();
  closeResults();
  expect(button('选 2 号').getAttribute('aria-pressed')).toBe('false');
  expect(button('确认').hasAttribute('disabled')).toBe(true);
  click('确认');
  expect(client.submit).toHaveBeenCalledTimes(1);
});

it.each([false, true])('重投 %s，到点后不能改选或确认，晚到的读数不能再开放', async (runoff) => {
  const table = wolves();
  table.vote(1, 2, false);
  if (runoff) {
    table.autoConfirm();
    table.tie();
    table.vote(1, 2, false);
  }
  const { client, update } = await tableAt(table.gameId, table.snapshot(1));
  selected(2);
  const change = button('选 3 号');
  const confirm = button('确认');
  await update(table.snapshot(0));
  expect(document.querySelector('.settlement')?.textContent).toContain('正在结算');
  fireEvent.click(change);
  fireEvent.click(confirm);
  expect(client.submit).not.toHaveBeenCalled();
  locked();
  await update(table.snapshot(1));
  locked();
  await poll(3_000);
  expect(button('刷新状态')).toBeTruthy();
});

it('改选断线后仅接受提交结束后发起的读取，未能核实前禁止再改或确认', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const initial = table.snapshot();
  const { client } = await tableAt(table.gameId, initial);
  const stale = deferred<GameViewResponse>();
  const result = deferred<SubmitResult>();
  client.submit.mockReturnValueOnce(result.promise);
  client.replay.mockReturnValue(new Promise(() => {}));
  client.game.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(new Error('读取失败'));
  click('选 3 号');
  await poll();
  locked();
  result.reject(new Error('断线'));
  await poll(0);
  stale.resolve(initial);
  await poll(0);
  locked();
  table.vote(1, 3, false);
  client.game.mockResolvedValue(table.snapshot());
  const warning = '尚未核实狼队进度，请重新核对。';
  expect(screen.getByText(warning)).toBeTruthy();
  click('重新核对');
  await poll(0);
  selected(3);
  expect(screen.queryByText(warning)).toBeNull();
  expect(client.replay).not.toHaveBeenCalled();
  expect(client.submit).toHaveBeenCalledTimes(1);
});

it('确认在途不能重复提交，服务端已结算进重投，旧回应不能解锁或覆盖新一轮选择', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const { client } = await tableAt(table.gameId, table.snapshot());
  const result = deferred<SubmitResult>();
  client.submit.mockReturnValueOnce(result.promise);
  click('确认');
  click('确认');
  expect(client.submit).toHaveBeenCalledTimes(1);
  table.vote(1, 2);
  table.tie();
  client.game.mockResolvedValue(table.snapshot());
  await poll();
  selected(2);
  const changed = deferred<SubmitResult>();
  client.submit.mockReturnValueOnce(changed.promise);
  click('选 4 号');
  result.resolve({ ok: false, error: { message: '上一轮已结束' } });
  await poll(0);
  locked();
  expect(screen.queryByText('上一轮已结束')).toBeNull();
  table.vote(1, 4, false);
  client.game.mockResolvedValue(table.snapshot());
  changed.resolve({ ok: true });
  await poll(0);
  selected(4);
  expect(client.submit).toHaveBeenCalledTimes(2);
});

it('狼聊到点后仍能看记录，不能再用回车、发送和准备完成，未到点时可用', async () => {
  const lobby = lobbyState({ seed: 13 });
  const start = step(lobby, startActionOf(lobby));
  const chat = step(start.state, { type: 'WOLF_CHAT', seat: 7, ts: 2, text: '今晚先看 2 号' });
  const events = [...start.events, ...chat.events];
  const first = {
    version: chat.state.seq,
    view: project({ state: chat.state, events, observer: 1, pending: 'chat' }),
    timer: { phase: 'NIGHT_WOLF_CHAT', remainingSeconds: 1, totalSeconds: 100 },
  };
  const { client, update } = await tableAt(chat.state.gameId, first);
  const input = screen.getByRole('textbox', { name: '狼队讨论' });
  const form = input.closest('form');
  if (!form) throw Error('缺少狼聊表单');
  fireEvent.change(input, { target: { value: '再听听其他人' } });
  fireEvent.submit(form);
  await poll(0);
  expect(client.submit.mock.calls[0]?.[1].action).toMatchObject({
    type: 'WOLF_CHAT',
    text: '再听听其他人',
  });
  const ready = button('准备完成');
  const send = button('说');
  expect(ready.hasAttribute('disabled')).toBe(false);
  fireEvent.change(input, { target: { value: '迟到的消息' } });
  await update({ ...first, timer: { ...first.timer, remainingSeconds: 0 } });
  expect(document.querySelector('.settlement')?.textContent).toContain('正在结算');
  expect(screen.getByText(/今晚先看 2 号/)).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.submit(form);
  fireEvent.click(send);
  fireEvent.click(ready);
  await poll(0);
  expect(client.submit).toHaveBeenCalledTimes(1);
  expect(ready.hasAttribute('disabled')).toBe(true);
  expect(send.hasAttribute('disabled')).toBe(true);
});

it('暂选不再是合法目标时不能确认，之后重新选中有效目标仍能确认', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const first = table.snapshot();
  const { client, update } = await tableAt(table.gameId, first);
  selected(2);
  await update({ ...first, view: { ...first.view, wolfCandidates: [3, 4] } });
  expect(screen.queryByText(/当前选择：2 号/)).toBeNull();
  expect(button('确认').hasAttribute('disabled')).toBe(true);
  click('确认');
  expect(client.submit).not.toHaveBeenCalled();
  table.vote(1, 3, false);
  client.game.mockResolvedValue(table.snapshot());
  click('选 3 号');
  await poll(0);
  selected(3);
});

it('离上一秒结束仅 100 毫秒时进入重投，重投最后一秒完整可用，掉线后也会归零', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const { client, update } = await tableAt(table.gameId, table.snapshot(1));
  await poll(750);
  table.autoConfirm();
  table.tie();
  await update(table.snapshot(1));
  selected(2);
  client.game.mockRejectedValue(new Error('断线'));
  await poll(999);
  selected(2);
  await poll(1);
  locked();
  expect(document.querySelector('.settlement')).toBeTruthy();
  expect(client.submit).not.toHaveBeenCalled();
});

it('确认冲突带有更新版本，同轮较旧的读不能解锁，已确认的票不被缺票的投影撤销', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const { client, update } = await tableAt(table.gameId, table.snapshot());
  table.autoConfirm();
  const received = table.snapshot();
  client.submit.mockResolvedValueOnce({
    ok: false,
    error: { error: 'ALREADY_APPLIED', version: received.version, message: '动作已生效' },
  });
  click('确认');
  await poll(0);
  locked();
  await update(received);
  expect(screen.getByText(/你已确认投 2 号/)).toBeTruthy();
  const missing = received.view.privateEvents.filter(
    (event) => event.type !== 'WOLF_VOTE_CONFIRMED',
  );
  await update({ ...received, view: { ...received.view, privateEvents: missing } });
  expect(screen.getByText(/你已确认投 2 号/)).toBeTruthy();
  locked();
  expect(client.submit).toHaveBeenCalledTimes(1);
});

it('改选回包成功却只读到旧版本，不能用上一次的意向确认', async () => {
  const table = wolves();
  table.vote(1, 2, false);
  const { client, update } = await tableAt(table.gameId, table.snapshot());
  click('选 3 号');
  await poll();
  locked();
  table.vote(1, 3, false);
  await update(table.snapshot());
  selected(3);
  expect(client.submit).toHaveBeenCalledTimes(1);
});
