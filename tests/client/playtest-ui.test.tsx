import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SpeechFeed } from '@client/components/SpeechFeed';
import { VoteReceipt } from '@client/components/VoteInput';
import { ownDayVote } from '@client/game-state';
import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';
import { NightAction } from '@client/components/NightAction';

afterEach(cleanup);

describe('CR-020 · 投票回执', () => {
  it('显示已投给谁且不再留下可点的按钮', () => {
    render(<VoteReceipt target={3} />);
    expect(screen.getByText('你已投给 3 号，投票已锁定，不可更改。')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('自己这一票从只对自己可见的 VOTE_CAST 推导；唱票后下一轮重新开始', () => {
    const ctx = {
      self: { seat: 1 },
      publicEvents: [
        { seq: 10, type: 'VOTE_REVEALED', payload: {} },
        { seq: 20, type: 'VOTE_CAST', payload: { seat: 2, target: 3 } },
      ],
      privateEvents: [{ seq: 21, type: 'VOTE_CAST', payload: { seat: 1, target: 2 } }],
    } as unknown as ProjectedContext;
    expect(ownDayVote(ctx)).toMatchObject({ seat: 1, target: 2 });
    const nextRound = {
      ...ctx,
      publicEvents: [{ seq: 30, type: 'VOTE_REVEALED', payload: {} }],
    } as unknown as ProjectedContext;
    expect(ownDayVote(nextRound)).toBeUndefined();
  });
});

describe('CR-020 · 发言流滚动跟随', () => {
  it('用户到底部时新发言跟到可见；上翻后被新发言提示，不抢滚动', async () => {
    const scroll = vi.fn();
    const original = (HTMLElement.prototype as unknown as { scrollIntoView?: unknown })
      .scrollIntoView;
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scroll;
    try {
      const first = [{ id: 1, seat: 2, text: '第一条' }];
      const second = [...first, { id: 2, seat: 1, text: '我的长发言' }];
      const third = [...second, { id: 3, seat: 3, text: '第三条' }];
      const { rerender } = render(<SpeechFeed lines={first} />);
      const list = screen.getByRole('list');
      Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(list, 'clientHeight', { value: 400, configurable: true });
      scroll.mockClear();

      rerender(<SpeechFeed lines={second} />);
      expect(scroll).toHaveBeenCalled();

      list.scrollTop = 0;
      fireEvent.scroll(list);
      await waitFor(() => expect(screen.queryByText(/有新发言/)).toBeNull());
      scroll.mockClear();
      rerender(<SpeechFeed lines={third} />);
      expect(screen.getByRole('button', { name: /有新发言 · 1 条/ })).toBeTruthy();
      expect(scroll).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: /有新发言 · 1 条/ }));
      await waitFor(() => expect(scroll).toHaveBeenCalled());
    } finally {
      (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView = original;
    }
  });
});

describe('CR-020 · 竞选时间标签', () => {
  it('第 1 天警长竞选发言标为第 1 天，不标成第 1 夜', async () => {
    const ctx = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 1,
      aliveSeats: [1, 2],
      deadSeats: [],
      publicEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'GAME_STARTED',
          visibleTo: 'public',
          payload: {},
        },
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'SHERIFF_ELECTION_STARTED',
          visibleTo: 'public',
          payload: { day: 1 },
        },
        {
          gameId: 'g',
          seq: 3,
          ts: 0,
          type: 'SHERIFF_SPEECH',
          visibleTo: 'public',
          payload: { seat: 2, text: '我来竞选警长。' },
        },
      ],
      privateEvents: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'available', poison: 'available' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [],
      pending: null,
    } as unknown as ProjectedContext;
    const client = {
      game: async () => ({ version: 1, view: ctx }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      voiceStatus: async () => undefined,
      turnStatus: async () => undefined,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    const tag = await screen.findByText('竞选发言');
    expect(tag.closest('li')?.textContent).toContain('第 1 天');
    expect(tag.closest('li')?.textContent).not.toContain('第 1 夜');
  });
});

describe('RFC-026 · 女巫自救入口', () => {
  it('刀口是自己时不显示可点的解药按钮，给出不能自救的说明', () => {
    render(
      <NightAction
        pending="witch"
        targets={[2]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={1}
        selfSeat={1}
        wolfVotes={[]}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
      />,
    );

    expect(screen.queryByRole('button', { name: /用解药救/ })).toBeNull();
    expect(screen.getByText(/女巫不能自救/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '用毒药毒 2 号' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '不用药' })).toBeTruthy();
  });
});

describe('RFC-026 · 对局加载失败', () => {
  it('首次 GET 失败时仍在加载占位旁显示错误，不只剩「正在发牌…」', async () => {
    const client = {
      game: async () => {
        throw new Error('网络失败');
      },
      replay: async () => {
        throw new Error('复盘也不可用');
      },
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    expect((await screen.findByRole('alert')).textContent).toContain('网络失败');
    expect(screen.getByText('正在发牌…')).toBeTruthy();
  });
});

describe('RFC-026 · 自动推进设置', () => {
  it('设置菜单的「语音播完后自动下一条」默认勾选，并可关闭', async () => {
    const ctx = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 1,
      aliveSeats: [1],
      deadSeats: [],
      publicEvents: [],
      privateEvents: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'available', poison: 'available' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [],
      pending: null,
    } as unknown as ProjectedContext;
    const client = {
      game: async () => ({ version: 1, view: ctx }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      voiceStatus: async () => undefined,
      turnStatus: async () => undefined,
    } as unknown as ApiClient;
    render(<App gameId="g" client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /菜单/ }));
    fireEvent.click(screen.getByRole('tab', { name: '设置' }));
    const checkbox = screen.getByRole('checkbox', { name: '语音播完后自动下一条' });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(false);
  });
});
