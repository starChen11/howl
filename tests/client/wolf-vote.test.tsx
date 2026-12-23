import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { NightAction } from '@client/components/NightAction';
import { hunterView } from '../fixtures/player-views';

afterEach(cleanup);

describe('RUL-13 · 狼队投票界面', () => {
  function wolfVoteView(partial: Record<string, unknown> = {}) {
    return {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'NIGHT',
      aliveSeats: [1, 2, 3, 4],
      deadSeats: [],
      pending: 'wolf-vote',
      legalTargets: [2, 3],
      wolfVoteOpen: true,
      wolfCandidates: [2, 3],
      privateEvents: [
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 4, target: 2, confirmed: false },
        },
      ],
      ...partial,
    };
  }

  function clientFor(view: unknown) {
    return {
      game: async () => ({ version: 3, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;
  }

  it('显示实时票型与候选，没有弃权', async () => {
    render(<App gameId="g" client={clientFor(wolfVoteView())} />);

    await screen.findByText(/4 号想投 2 号（未确认）/);
    expect(screen.getByRole('button', { name: '选 2 号' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '选 3 号' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
  });

  it('自己投完后保留面板并显示「等待队友」，按钮不可点', async () => {
    render(
      <App
        gameId="g"
        client={clientFor(
          wolfVoteView({
            pending: null,
            legalTargets: [],
            privateEvents: [
              {
                gameId: 'g',
                seq: 2,
                ts: 0,
                type: 'WOLF_VOTE_CAST',
                visibleTo: 'wolves',
                payload: { seat: 1, target: 2, confirmed: true },
              },
            ],
          }),
        )}
      />,
    );

    await screen.findByText(/你已确认投 2 号/);
    expect(screen.queryByRole('button', { name: '选 2 号' })).toBeNull();
    expect(screen.queryByRole('button', { name: '确认' })).toBeNull();
  });

  it('选择 → 改选 → 确认提交 confirmed:true；确认后界面不再询问', async () => {
    const user = userEvent.setup();
    const submitted: unknown[] = [];
    let votes: { seat: number; target: number; confirmed: boolean }[] = [];
    let version = 10;
    const view = () =>
      wolfVoteView({
        pending: null,
        legalTargets: [],
        privateEvents: votes.map((vote, index) => ({
          gameId: 'g',
          seq: index + 1,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: vote,
        })),
      });
    const client = {
      game: async () => ({ version, view: view() }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async (_gameId: string, body: unknown) => {
        submitted.push(body);
        const action = (body as { action: { seat: number; target: number; confirmed: boolean } })
          .action;
        votes = [{ seat: action.seat, target: action.target, confirmed: action.confirmed }];
        version += 1;
        return { ok: true as const };
      },
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    // 还轮不到自己（pending:null），但 wolfVoteOpen 时也必须发 WOLF_VOTE，不能变成 SEER_CHECK。
    await user.click(await screen.findByRole('button', { name: '选 2 号' }));
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({
      action: { type: 'WOLF_VOTE', seat: 1, target: 2, confirmed: false },
    });
    await screen.findByText(/当前选择：2 号（未确认）/);

    await user.click(await screen.findByRole('button', { name: '选 3 号' }));
    await waitFor(() => expect(submitted).toHaveLength(2));
    expect(submitted[1]).toMatchObject({
      action: { type: 'WOLF_VOTE', seat: 1, target: 3, confirmed: false },
    });
    await screen.findByText(/当前选择：3 号（未确认）/);

    await user.click(await screen.findByRole('button', { name: '确认' }));
    await waitFor(() => expect(submitted).toHaveLength(3));
    expect(submitted[2]).toMatchObject({
      action: { type: 'WOLF_VOTE', seat: 1, target: 3, confirmed: true },
    });
    await screen.findByText(/你已确认投 3 号/);
    expect(screen.queryByRole('button', { name: '确认' })).toBeNull();
    expect(screen.queryByRole('button', { name: '选 2 号' })).toBeNull();
    expect(screen.queryByRole('button', { name: '选 3 号' })).toBeNull();
  });
});

describe('RUL-13 · 还没轮到自己投票时不能显示「已投票」', () => {
  it('没轮到自己也能先选目标：pending:null 时按 wolfVoteOpen 发 WOLF_VOTE', async () => {
    const user = userEvent.setup();
    const submitted: unknown[] = [];
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'NIGHT',
      pending: null,
      legalTargets: [],
      wolfVoteOpen: true,
      wolfCandidates: [2, 3],
      privateEvents: [
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 4, target: 2, confirmed: false },
        },
      ],
    };
    const client = {
      game: async () => ({ version: 3, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async (_gameId: string, body: unknown) => {
        submitted.push(body);
        return { ok: true as const };
      },
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByText(/4 号想投 2 号（未确认）/);
    expect(screen.getByRole('button', { name: '选 3 号' })).toBeTruthy();
    expect(document.body.textContent).toMatch(/已确认 0\/\d+ 票/);
    await user.click(screen.getByRole('button', { name: '选 3 号' }));
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({
      action: { type: 'WOLF_VOTE', seat: 1, target: 3, confirmed: false },
    });
  });
});

describe('RUL-13 · 票型只显示当前一轮', () => {
  it('唱票（REVEALED）之后旧票不再显示', async () => {
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'NIGHT',
      pending: 'wolf-vote',
      legalTargets: [2, 3],
      wolfVoteOpen: true,
      wolfCandidates: [2, 3],
      privateEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 1, target: 5 },
        },
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'WOLF_VOTE_REVEALED',
          visibleTo: 'wolves',
          payload: { votes: [], tied: [2, 3] },
        },
        {
          gameId: 'g',
          seq: 3,
          ts: 0,
          type: 'WOLF_VOTE_CAST',
          visibleTo: 'wolves',
          payload: { seat: 4, target: 2, confirmed: false },
        },
      ],
    };
    const client = {
      game: async () => ({ version: 4, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByText(/4 号想投 2 号（未确认）/);
    expect(screen.queryByText(/1 号想投 5 号/)).toBeNull();
  });
});

describe('RUL-15 · 选择后确认', () => {
  it('有未确认选择时「确认」可点；已确认后锁定', async () => {
    const user = userEvent.setup();
    let confirmed = 0;
    const { unmount } = render(
      <NightAction
        pending="wolf-vote"
        targets={[2, 3]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[{ seat: 1, target: 2, confirmed: false }]}
        selfSeat={1}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onConfirmVote={() => (confirmed += 1)}
      />,
    );
    await user.click(screen.getByRole('button', { name: '确认' }));
    expect(confirmed).toBe(1);
    unmount();

    render(
      <NightAction
        pending="wolf-vote"
        targets={[2, 3]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[{ seat: 1, target: 2, confirmed: true }]}
        selfSeat={1}
        selfConfirmed
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onConfirmVote={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: '确认' })).toBeNull();
  });
});

describe('RUL-15 · 弃权票显示', () => {
  it('票型里的 abstain 显示为「弃权」', async () => {
    render(
      <NightAction
        pending="wolf-vote"
        targets={[2, 3]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[{ seat: 1, target: 'abstain', confirmed: true }]}
        selfSeat={1}
        selfConfirmed
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onConfirmVote={() => undefined}
      />,
    );
    expect(document.body.textContent).toContain('已确认弃权');
    expect(document.body.textContent).not.toContain('abstain');
  });
});
