import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';
import type { TruthView } from '@shared/truth';

/**
 * RFC-033 AC-11：观战真相浮层抽屉（role="dialog" aria-modal="true"）。
 *
 * - 出局后点「打开真相视图」在独立模态抽屉按阵营展示 9 席头像、身份与夜间行动；
 * - `.app__footer` 不再塞入长真相列表；
 * - 支持初始聚焦、Tab 焦点陷阱、Escape 关闭并归还焦点且恢复公开视角。
 */

afterEach(cleanup);

function deadSpectatorView(): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: false, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [2, 3, 4, 5, 6, 7, 8, 9],
    deadSeats: [1],
    publicEvents: [
      {
        gameId: 'g',
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
      } as never,
    ],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: null,
  };
}

function fullTruth(): TruthView {
  return {
    seats: [
      { seat: 1, role: 'villager', roleLabel: '村民', alive: false, actions: [] },
      { seat: 2, role: 'wolf', roleLabel: '狼人', alive: true, actions: ['袭击了 1 号'] },
      { seat: 3, role: 'wolf', roleLabel: '狼人', alive: true, actions: [] },
      { seat: 4, role: 'wolf', roleLabel: '狼人', alive: true, actions: [] },
      { seat: 5, role: 'seer', roleLabel: '预言家', alive: true, actions: ['验了 2 号（狼人）'] },
      { seat: 6, role: 'witch', roleLabel: '女巫', alive: true, actions: ['不用药'] },
      { seat: 7, role: 'hunter', roleLabel: '猎人', alive: true, actions: [] },
      { seat: 8, role: 'villager', roleLabel: '村民', alive: true, actions: [] },
      { seat: 9, role: 'villager', roleLabel: '村民', alive: true, actions: [] },
    ],
    deaths: [{ seat: 1, day: 2, cause: 'wolf' }],
    wolfVotes: [{ day: 1, votes: [{ seat: 2, target: 1 }] }],
  };
}

describe('RFC-033 AC-11 · 观战真相浮层抽屉', () => {
  it('按住关闭真相视图的键不会立即重新打开它，松开后仍能开启', async () => {
    const user = userEvent.setup();
    const client = {
      game: async () => ({ version: 8, seed: 13, view: deadSpectatorView() }),
      openStream: () => () => undefined,
      truth: async () => fullTruth(),
    } as unknown as ApiClient;
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const result = screen.queryByRole('button', { name: '知道了' });
    if (result) await user.click(result);
    const trigger = await screen.findByRole('button', { name: '打开真相视图' });
    await user.click(trigger);
    const panel = await screen.findByRole('dialog', { name: '真相视图' });
    await user.tab();
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: '关闭' }));
    await user.keyboard('{Enter>}');
    expect(document.activeElement).toBe(trigger);
    expect(fireEvent.keyDown(trigger, { key: 'Enter', repeat: true })).toBe(false);
    await user.keyboard('{/Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: '真相视图' })).toBeTruthy();
  });

  it('打开后以 aria-modal 浮层分阵营展示 9 席，不撑高 .app__footer，Escape 关闭并归还焦点', async () => {
    const user = userEvent.setup();
    const client = {
      game: async () => ({ version: 8, seed: 13, view: deadSpectatorView() }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => fullTruth(),
      replay: async () => null,
    } as unknown as ApiClient;

    const { container } = render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const dismiss = screen.queryByRole('button', { name: '知道了' });
    if (dismiss !== null) await user.click(dismiss);

    const opener = await screen.findByRole('button', { name: '打开真相视图' });
    await user.click(opener);

    const dialog = await screen.findByRole('dialog', { name: '真相视图' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByRole('heading', { name: '狼人阵营' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: '神职阵营' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: '村民阵营' })).toBeTruthy();
    expect(dialog.querySelectorAll('.truth__seat-item')).toHaveLength(9);

    // 关键约束：.app__footer 内不再挂载 .truth 长列表
    const footer = container.querySelector('.app__footer');
    expect(footer?.querySelector('.truth')).toBeNull();

    // 初始焦点进入模态抽屉内部，且 Tab / Shift+Tab 在末尾与首项处均回绕不逃逸（B4 回归锁）
    expect(dialog.contains(document.activeElement)).toBe(true);
    const closeBtn = within(dialog).getByRole('button', { name: '关闭' });
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeBtn);
    // 已在抽屉末尾可聚焦元素上继续 Tab：若陷阱失效，焦点会逃出 dialog 落到页面按钮或 body
    await user.keyboard('{Tab}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Tab}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    // 在抽屉首位可聚焦元素上 Shift+Tab：若陷阱失效，焦点会向后逃出 dialog
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    // Escape 只关闭真相抽屉、不打开 GameMenu，并将焦点还给触发按钮
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '真相视图' })).toBeNull());
    expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull();
    expect(screen.getByRole('button', { name: '打开真相视图' })).toBe(document.activeElement);
  });

  it('C-478 · 抽屉按原动作日次展示 9 号跨夜系统弃权与同席跨日补位', async () => {
    const user = userEvent.setup();
    const client = {
      game: async () => ({ version: 8, seed: 13, view: deadSpectatorView() }),
      openStream: () => () => undefined,
      truth: async () => ({
        ...fullTruth(),
        degraded: [
          { seat: 9, day: 1 },
          { seat: 9, day: 2 },
        ],
      }),
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const dismiss = screen.queryByRole('button', { name: '知道了' });
    if (dismiss !== null) await user.click(dismiss);

    await user.click(await screen.findByRole('button', { name: '打开真相视图' }));
    const dialog = await screen.findByRole('dialog', { name: '真相视图' });
    expect(within(dialog).getByRole('heading', { name: '系统补位' })).toBeTruthy();
    expect(
      within(dialog).getByText('9 号（第 1 天）：本轮模型未给出可用结果，已用系统默认动作补齐'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText('9 号（第 2 天）：本轮模型未给出可用结果，已用系统默认动作补齐'),
    ).toBeTruthy();
  });
});
