import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ballotRounds } from '../fixtures/ballot-rounds';
import { ApiClient } from '@client/api';
import { closeResults, poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function cast() {
  click('投 8 号');
  click('确认投给 8 号');
}

describe.each([false, true])('RFC-035 · 票据核对边界，警下 %s', (sheriff) => {
  const { gameId, initial, receipt } = ballotRounds(sheriff);

  it('本人投下最后一票，同一响应唱票，进入重投不再提示上一票尚未确认', async () => {
    const last = ballotRounds(sheriff, true);
    const { client } = await tableAt(last.gameId, last.initial);
    const { view, version } = last.pk;
    const events = [...view.publicEvents, ...view.privateEvents].sort((a, b) => a.seq - b.seq);
    const types = events.filter((e) => e.seq > last.initial.version).map((e) => e.type);
    expect(types.slice(0, 2)).toEqual(
      sheriff ? ['SHERIFF_VOTE_CAST', 'SHERIFF_VOTE_REVEALED'] : ['VOTE_CAST', 'VOTE_REVEALED'],
    );
    const api = new ApiClient({ fetchImpl: async () => Response.json({ version, events }) });
    client.submit.mockImplementationOnce((id, body) => api.submit(id, body));
    client.game.mockResolvedValueOnce(last.runoff);
    cast();
    await poll(0);
    closeResults();
    expect(screen.getByRole('button', { name: '投 8 号' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(screen.queryByRole('region', { name: '投票回执' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('明确未收后可以重选，不再让玩家继续等核对', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockRejectedValueOnce(new Error('断线'));
    cast();
    await poll(0);
    expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('未收到');
    expect(screen.queryByRole('button', { name: '重新核对' })).toBeNull();
    client.game.mockResolvedValueOnce(receipt);
    await poll();
    expect(screen.getByRole('region', { name: '投票回执' }).textContent).toContain('投给 5 号');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('核对后已经重投，不再提醒补交上轮的票', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockRejectedValueOnce(new Error('断线'));
    client.game.mockResolvedValueOnce(ballotRounds(sheriff).runoff);
    cast();
    await poll(0);
    closeResults();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
    expect(screen.getByRole('button', { name: '投 8 号' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('明确拒绝时重读原轮仍保留具体原因', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockResolvedValueOnce({ ok: false, error: { message: '投票未生效' } });
    cast();
    await poll(0);
    expect(screen.getByRole('alert').textContent).toContain('投票未生效');
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('投票直接收到对局已释放的回答，旧轮询不能再交出选票', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockResolvedValueOnce({
      ok: false,
      released: true,
      error: { message: '对局已释放' },
    });
    client.game.mockClear();
    cast();
    await poll();
    expect(screen.queryByRole('button', { name: '投 8 号' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('已结束');
    expect(screen.getByRole('button', { name: '重新核对' })).toBeTruthy();
    expect(client.game).not.toHaveBeenCalled();
    expect(client.replay).toHaveBeenCalled();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('核对时普通读取中断只查本局，不提前读取复盘，也不自动重投', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockRejectedValueOnce(new Error('收票未知'));
    client.game.mockRejectedValueOnce(new Error('网络暂不可用'));
    cast();
    await poll(0);
    expect(screen.getByRole('button', { name: '重新核对' })).toBeTruthy();
    expect(client.replay).not.toHaveBeenCalled();
    client.game.mockResolvedValueOnce(receipt);
    click('重新核对');
    await poll(0);
    expect(screen.getByRole('region', { name: '投票回执' }).textContent).toContain('投给 5 号');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it.each(['查不到局号', '本人变成了别的座位'] as const)(
    '%s 时不能证明本局未收票',
    async (cause) => {
      const { client } = await tableAt(gameId, initial);
      client.submit.mockRejectedValueOnce(new Error('收票未知'));
      const view =
        cause === '查不到局号'
          ? { ...initial.view, publicEvents: [], privateEvents: [] }
          : { ...initial.view, self: { ...initial.view.self, seat: 3 as const } };
      client.game.mockResolvedValueOnce({ ...initial, view });
      cast();
      await poll(0);
      expect(screen.queryByRole('button', { name: '投 8 号' })).toBeNull();
      click('重新核对');
      await poll(0);
      expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
      expect(client.submit).toHaveBeenCalledTimes(1);
    },
  );
});
