import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@client/App';
import { ApiClient } from '@client/api';
import { ReplayPage } from '@client/pages/ReplayPage';
import { gameView, snapshot, makeAsk } from '../helpers/postmortem-voice';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});
const record = {
  ...snapshot,
  aiMode: 'scripted' as const,
  timeline: [
    { seq: 9, phase: 'DAY_SPEECH', day: 2, text: '上一个节点' },
    { seq: 10, phase: 'FINISHED', day: 2, text: '对局结束', evidence: { kind: 'end' as const } },
  ],
};
it('RFC-037 · 视角 410 单独报告，普通失败仍然只回落', async () => {
  for (const status of [410, 404]) {
    const api = new ApiClient({ fetchImpl: async () => new Response('{}', { status }) });
    const response = api.replayPerspective('g', 3, 9);
    if (status === 410) await expect(response).rejects.toMatchObject({ status: 410 });
    else await expect(response).resolves.toBeNull();
  }
});
it.each([true, false])(
  'RFC-037 · 终局停止局中轮询，切视角只查一次，释放状态 %s',
  async (released) => {
    const user = userEvent.setup();
    const turn = gameView({ phase: 'FINISHED', pending: null });
    const game = vi.fn(async () => {
      if (released) throw new Error('读取对局失败：410');
      return { view: turn, version: 10, ai: { mode: 'model' } };
    });
    const replay = vi.fn(async () => ({ ...record }));
    const replayPerspective = vi.fn(async () => {
      if (released) throw Object.assign(new Error('gone'), { status: 410 });
      return { seat: 2, seq: 10, view: turn };
    });
    const restart = vi.fn(async () => null);
    const client = { game, replay, replayPerspective, restart, openStream: () => () => undefined };
    render(<App gameId="g" client={client as unknown as ApiClient} />);
    await user.click(await screen.findByRole('button', { name: '进入完整复盘' }));
    await user.click(screen.getByRole('button', { name: '视角 2号' }));
    await waitFor(() => expect(replayPerspective).toHaveBeenCalledWith('g', 2, 10));
    const counts = [game.mock.calls.length, replay.mock.calls.length];
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    expect([game.mock.calls.length, replay.mock.calls.length]).toEqual(counts);
    expect(replayPerspective).toHaveBeenCalledTimes(1);
    if (released) expect(screen.getByText(/该视角已不可用/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '上一个节点' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '再来一局' }));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(restart).toHaveBeenCalledWith(released ? 'scripted' : 'model');
  },
);

it('RFC-037 · 通过菜单和快捷入口进同一个面板，离开时回到原来的节点、焦点和位置', async () => {
  const user = userEvent.setup();
  const ask = vi.fn(makeAsk());
  render(
    <ReplayPage
      snapshot={record}
      playerSeat={1}
      postmortem={ask}
      initialCurtainOpen={false}
      onRestart={() => undefined}
    />,
  );
  const seat = screen.getByRole('button', { name: '视角 4号' });
  await user.click(seat);
  await user.click(screen.getByRole('button', { name: '上一个节点' }));
  const list = screen.getByRole('region', { name: '复盘时间线' }).querySelector('ol');
  if (!list) throw new Error('时间线缺失');
  list.scrollTop = 111;
  const opener = screen.getByRole('button', { name: '赛后拷问' });
  await user.click(opener);
  const panel = screen.getByRole('region', { name: '赛后拷问' });
  expect(panel.contains(document.activeElement)).toBe(true);
  await user.click(screen.getByRole('button', { name: '2 号·狼人' }));
  await user.type(screen.getByLabelText('拷问内容'), '怎么投的？');
  await user.click(screen.getByRole('button', { name: '提问' }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  list.scrollTop = 55;
  await user.click(screen.getByRole('button', { name: '收起赛后拷问' }));
  expect(document.activeElement).toBe(opener);
  expect(list.scrollTop).toBe(111);
  expect(seat.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '上一个节点' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  const resume = screen.getByRole('button', { name: '继续拷问' });
  await user.click(resume);
  expect(panel.contains(document.activeElement)).toBe(true);
  expect(screen.getByRole('region', { name: '赛后拷问' })).toBe(panel);
  await user.click(screen.getByRole('button', { name: '收起赛后拷问' }));
  expect(document.activeElement).toBe(resume);
  expect(ask).toHaveBeenCalledTimes(1);
});
it('RFC-037 · 缺少玩家席位，菜单和面板都不显示拷问', () => {
  render(
    <ReplayPage
      snapshot={record}
      postmortem={makeAsk()}
      initialCurtainOpen={false}
      onRestart={() => undefined}
    />,
  );
  expect(screen.queryByRole('button', { name: /拷问/ })).toBeNull();
  expect(screen.queryByRole('region', { name: '赛后拷问' })).toBeNull();
});

it('错过终局再收到 410，快照只读一次，过期局中响应不能抢回页面或重开模式', async () => {
  const user = userEvent.setup();
  const active = {
    view: gameView({ phase: 'NIGHT', pending: null, publicEvents: [] }),
    version: 2,
    ai: { mode: 'model' },
  };
  let restore: (result: typeof active) => void = () => {
    throw new Error('缺少在途局中响应');
  };
  const game = vi
    .fn()
    .mockResolvedValueOnce(active)
    .mockImplementationOnce(
      () =>
        new Promise<typeof active>((resolve) => {
          restore = resolve;
        }),
    )
    .mockRejectedValue(Object.assign(new Error('读取对局失败：410'), { status: 410 }));
  let resolveReplay: (s: typeof record) => void = () => {
    throw new Error('未取快照');
  };
  const pending = new Promise<typeof record>((resolve) => {
    resolveReplay = resolve;
  });
  const replay = vi.fn(() => pending);
  const close = vi.fn();
  const restart = vi.fn(async () => null);
  const client = { game, replay, openStream: () => close, restart };
  render(<App gameId="g" client={client as unknown as ApiClient} />);
  expect(await screen.findByRole('heading', { name: '你的身份' })).toBeTruthy();
  await waitFor(() => expect(replay).toHaveBeenCalledWith('g'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180));
    resolveReplay(record);
  });
  const enter = await screen.findByRole('button', { name: '进入完整复盘' });
  expect(replay).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  const reads = game.mock.calls.length;
  await act(async () => {
    restore(active);
    await new Promise((resolve) => setTimeout(resolve, 360));
  });
  expect(game).toHaveBeenCalledTimes(reads);
  expect(replay).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading', { name: '你的身份' })).toBeNull();
  await user.click(enter);
  await user.click(screen.getByRole('button', { name: '再来一局' }));
  expect(restart).toHaveBeenCalledTimes(1);
  expect(restart).toHaveBeenCalledWith('scripted');
});

it('释放后的其他局快照不能替代本局，继续等待正确的记录', async () => {
  const game = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error('读取对局失败：410'), { status: 410 }));
  const replay = vi
    .fn()
    .mockResolvedValueOnce({ ...record, gameId: 'previous' })
    .mockResolvedValue(record);
  render(
    <App
      gameId="g"
      client={{ game, replay, openStream: () => () => {} } as unknown as ApiClient}
    />,
  );
  expect(await screen.findByRole('button', { name: '进入完整复盘' })).toBeTruthy();
  expect(replay).toHaveBeenCalledTimes(2);
});
