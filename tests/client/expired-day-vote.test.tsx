import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { App } from '@client/App';
import { scriptedAgent } from '@server/ai/agent';
import { votingGame } from '../fixtures/day-vote';

async function show(game: Awaited<ReturnType<typeof votingGame>>) {
  vi.spyOn(game.api, 'openStream').mockReturnValue(() => undefined);
  render(<App gameId={game.gameId} client={game.api} />);
  const button = await screen.findByRole('button', { name: '知道了' });
  fireEvent.click(button);
}

it('自曝打断当天唱票，次日 3 号照常选择、确认并拿到新回执', async () => {
  const game = await votingGame(3);
  const { api, app, gameId, advanceTo } = game;
  try {
    const first = await api.game(gameId);
    expect(
      await api.submit(gameId, {
        expectedVersion: first.version,
        action: { type: 'VOTE', seat: 3, target: 1, ts: Date.now() },
      }),
    ).toEqual({
      ok: true,
      version: first.version + 1,
      receipt: { seq: first.version + 1, target: 1 },
    });
    await advanceTo('DAY_VOTE', 2, async (input) =>
      input.phase === 'DAY_VOTE' && input.seat === 2
        ? { action: { type: 'SELF_EXPOSE', seat: 2, ts: Date.now() } }
        : scriptedAgent(input),
    );
    const { view } = await api.game(gameId);
    expect(view.pending).toBe('vote');
    expect(view.legalTargets).toEqual([1, 4, 5, 6, 'abstain']);
    expect(view.publicEvents.some((e) => e.type === 'SELF_EXPOSE')).toBe(true);
    expect(view.publicEvents.some((e) => e.type === 'VOTE_REVEALED')).toBe(false);
    await show(game);
    expect(screen.queryByText(/你已投给 1 号/)).toBeNull();
    expect(screen.getAllByRole('button', { name: /^投 \d+ 号$/ })).toHaveLength(4);
    expect(screen.getByRole('button', { name: '弃权' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '投 4 号' }));
    fireEvent.click(screen.getByRole('button', { name: '确认投给 4 号' }));
    await screen.findByText(/你已投给 4 号/);
  } finally {
    cleanup();
    await app.close();
  }
});

it('确认时已入夜，显示原因且不再发送，迟到的同版本自曝也能识别规则拒绝', async () => {
  const game = await votingGame(1);
  const { api, app, gameId, advanceTo } = game;
  try {
    // 玩家还在看上一轮的真实画面，确认前的最新 GET 要看到另一番局面。
    const previous = await api.game(gameId);
    const stale = vi.spyOn(api, 'game').mockResolvedValue(previous);
    await show(game);
    fireEvent.click(screen.getByRole('button', { name: /自曝身份/ }));
    const confirm = screen.getByRole('button', { name: '确认自曝' });
    await advanceTo('NIGHT_WOLF_CHAT', 2, async (input) =>
      input.phase === 'DAY_VOTE'
        ? { action: { type: 'VOTE', seat: input.ctx.self.seat, target: 'abstain', ts: Date.now() } }
        : scriptedAgent(input),
    );
    stale.mockRestore();
    const submit = vi.spyOn(api, 'submit');
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(screen.queryByRole('alert')?.textContent).toMatch(/当前阶段.*无法自曝/),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /自曝身份/ })).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain('自曝');
    expect(submit).not.toHaveBeenCalled();

    // 独立走一遍真实客户端与路由。HTTP 200 同样可能携带规则拒绝。
    const latest = await api.game(gameId);
    const rejected = await api.submit(gameId, {
      expectedVersion: latest.version,
      action: { type: 'SELF_EXPOSE', seat: 1, ts: Date.now() },
    });
    const after = await api.game(gameId);
    expect(after.view.privateEvents).toContainEqual(
      expect.objectContaining({
        type: 'REJECTED',
        seq: latest.version + 1,
        payload: expect.objectContaining({ actionType: 'SELF_EXPOSE', code: 'PHASE_MISMATCH' }),
      }),
    );
    expect(rejected).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/当前阶段.*无法自曝/) },
    });
    if (!rejected.ok)
      expect(rejected.error.message).not.toMatch(/NIGHT|SELF_EXPOSE|PHASE_MISMATCH/);
  } finally {
    cleanup();
    await app.close();
  }
});
