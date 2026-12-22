import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameViewResponse } from '@client/api';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string) => screen.getByRole('button', { name });

// 轮询已经返回，React 还没提交下一帧。点击玩家此刻实际看到的确认按钮。
async function confirmWhileRefreshing(
  gameId: string,
  shown: GameViewResponse,
  incoming: GameViewResponse,
  target: number,
) {
  const { client } = await tableAt(gameId, shown);
  client.submit.mockImplementation(() => new Promise(() => {}));
  fireEvent.click(button('投 ' + target + ' 号'));
  const confirm = button('确认投给 ' + target + ' 号');
  client.game.mockClear().mockResolvedValue(incoming);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150);
    expect(client.game).toHaveBeenCalledTimes(1);
    expect(confirm.isConnected).toBe(true);
    fireEvent.click(confirm);
  });
  return client.submit;
}

describe.each([false, true])('RFC-035 · 刷新与确认同帧，警下 %s', (sheriff) => {
  const { gameId, initial, runoff, receipt } = ballotRounds(sheriff);
  const type = sheriff ? 'SHERIFF_VOTE' : 'VOTE';

  it.each([false, true])('同版本的轮询不能吞掉确认，重投 %s', async (again) => {
    const shown = again ? runoff : initial;
    const target = again ? 8 : 5;
    const submit = await confirmWhileRefreshing(gameId, shown, structuredClone(shown), target);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(gameId, {
      expectedVersion: shown.version,
      action: { type, target, seat: 1, ts: expect.any(Number) },
    });
    expect(document.querySelector('.status__facts')?.textContent).toContain('正在提交');
    expect(document.querySelectorAll('.vote button:enabled')).toHaveLength(0);
  });

  it('确认时已收到新版牌局，保留原提交版本并说明没有送票', async () => {
    const submit = await confirmWhileRefreshing(
      gameId,
      initial,
      { ...initial, version: initial.version + 1 },
      8,
    );
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByText(/这一票没有送出/)).toBeTruthy();
  });

  it('同一版本内也要以刚收到的合法目标为准', async () => {
    const { view } = initial;
    const incoming = {
      ...initial,
      view:
        view.sheriff && sheriff
          ? {
              ...view,
              sheriff: { ...view.sheriff, withdrawn: [...view.sheriff.withdrawn, 8 as const] },
            }
          : { ...view, legalTargets: view.legalTargets.filter((seat) => seat !== 8) },
    };
    const submit = await confirmWhileRefreshing(gameId, initial, incoming, 8);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '投 8 号' })).toBeNull();
  });

  it.each([
    ['服务器已收票', receipt],
    ['转为重投', runoff],
    [
      '时限刚归零',
      { ...initial, timer: { phase: initial.view.phase, totalSeconds: 120, remainingSeconds: 0 } },
    ],
  ] as const)('%s，旧确认不能再送票', async (_label, incoming) => {
    const submit = await confirmWhileRefreshing(gameId, initial, incoming, 8);
    expect(submit).not.toHaveBeenCalled();
  });
});
