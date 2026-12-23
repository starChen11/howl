import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient, GameViewResponse } from '@client/api';
import { step } from '@engine/step';
import { project } from '@server/project';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { nightTrace } from '../fixtures/night';
import { closeResults, poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function wolfVote() {
  const { state, events } = nightTrace(13);
  const later = step(state, {
    type: 'WOLF_VOTE',
    seat: 7,
    target: 3,
    confirmed: true,
    ts: state.seq + 1,
  });
  function snapshot(table: typeof state, history: typeof events): GameViewResponse {
    return {
      version: table.seq,
      view: project({ state: table, events: history, pending: 'wolf-vote', observer: 1 }),
      timer: { phase: table.phase, remainingSeconds: 20, totalSeconds: 20 },
    };
  }
  return {
    gameId: state.gameId,
    initial: snapshot(state, events),
    next: snapshot(later.state, [...events, ...later.events]),
  };
}

function votes(phase: string) {
  if (phase === '狼队') return wolfVote();
  const sheriff = phase === '警下';
  const { gameId, initial } = ballotRounds(sheriff);
  return { gameId, initial, next: ballotRounds(sheriff, true).initial };
}

const unavailable = () => Object.assign(new Error('读取对局失败：503'), { status: 503 });
const button = (name: string) => screen.getByRole('button', { name });
it.each(['放逐', '警下', '狼队'])(
  '背景刷新先失败，%s投票冲突后仍能重新核对，不能自行重投',
  async (phase) => {
    const { gameId, initial, next } = votes(phase);
    expect(next.version).toBeGreaterThan(initial.version);
    const { client } = await tableAt(gameId, initial);
    client.replay.mockReturnValue(new Promise(() => {}));
    client.game.mockRejectedValueOnce(unavailable());
    await poll();

    // 在先前的读失败后才提交。模拟其他人抢先一票，第一次自动核对也断线。
    client.submit.mockResolvedValueOnce({
      ok: false,
      version: next.version,
      error: { error: 'VERSION_MISMATCH', message: '票箱有变化' },
    });
    client.game.mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue(next);
    const action = phase === '狼队' ? '选 2 号' : '弃权';
    fireEvent.click(button(action));
    await poll(0);
    const before = client.game.mock.calls.length;
    fireEvent.click(button('重新核对'));
    await poll(0);
    expect(client.game.mock.calls.length).toBe(before + 1);
    expect(button(action).hasAttribute('disabled')).toBe(false);
    expect(screen.queryByRole('button', { name: '重新核对' })).toBeNull();
    await poll(1100);
    expect(client.game.mock.calls.length).toBeGreaterThan(before + 1);
    expect(client.replay).not.toHaveBeenCalled();
    expect(client.submit).toHaveBeenCalledTimes(1);
  },
);

it('空闲时短暂读失败仍轮询本局，随后明确收到 410 才读一次复盘', async () => {
  const { gameId, initial } = votes('放逐');
  const { client } = await tableAt(gameId, initial);
  client.replay.mockReturnValue(new Promise(() => {}));
  client.game.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await poll(300);
  expect(client.game).toHaveBeenCalledTimes(3);
  expect(client.replay).not.toHaveBeenCalled();
  client.game.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 410 }));
  await poll(900);
  expect(client.game).toHaveBeenCalledTimes(4);
  expect(client.replay).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
});

it('进入牌桌前读取暂时失败，可以恢复到当局且不尝试读复盘', async () => {
  const next = ballotRounds(true);
  const { client, unmount } = await tableAt(next.gameId, next.initial);
  unmount();
  client.replay.mockReturnValue(new Promise(() => {}));
  client.game.mockRejectedValueOnce(unavailable());
  render(<App gameId={next.gameId} client={client as unknown as ApiClient} />);
  await poll(300);
  closeResults();
  expect(button('投 5 号').hasAttribute('disabled')).toBe(false);
  expect(client.replay).not.toHaveBeenCalled();
  expect(client.submit).not.toHaveBeenCalled();
});
