import { useState } from 'react';

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GameMenu } from '@client/components/GameMenu';

/**
 * RFC-012 AC-26 · ESC 菜单的键盘契约（C-282）。
 *
 * 只测「role=dialog 有没有挂上」会假绿：真实键盘用户会从对话框里用 Tab 走到
 * 背景的发言 tab。这里锁初始焦点、Tab / Shift+Tab 循环与关闭后的焦点归还。
 */

afterEach(cleanup);

function Harness() {
  const [open, setOpen] = useState(false);
  const close = vi.fn();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开菜单
      </button>
      <GameMenu
        open={open}
        onClose={() => {
          close();
          setOpen(false);
        }}
        role="villager"
        phaseHint="轮到你了。"
        voiceOn
        onVoiceChange={() => undefined}
        autoAdvance
        onAutoAdvanceChange={() => undefined}
      />
    </>
  );
}

describe('AC-26 · GameMenu 对话框焦点', () => {
  it('打开后初始焦点在对话框内，Tab / Shift+Tab 不会逃到背景', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole('button', { name: '打开菜单' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: '游戏菜单' });

    expect(document.activeElement).toBe(dialog);
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    // 背景的「打开菜单」按钮还在 DOM 里，但 Tab 不能穿过去。
    for (let hop = 0; hop < 12; hop += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(opener);
    }
    for (let hop = 0; hop < 12; hop += 1) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('焦点从最后一个控件往前回绕，第一个控件 Shift+Tab 回到最后一个', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: '打开菜单' }));
    const dialog = await screen.findByRole('dialog', { name: '游戏菜单' });
    const first = within(dialog).getByRole('button', { name: '关闭' });

    expect(document.activeElement).toBe(dialog);
    await user.tab();
    expect(document.activeElement).toBe(first);

    let last: Element | null = null;
    let wrapped = false;
    for (let hop = 0; hop < 50; hop += 1) {
      await user.tab();
      if (document.activeElement === first) {
        wrapped = true;
        break;
      }
      last = document.activeElement;
    }
    expect(wrapped).toBe(true);
    expect(last).not.toBeNull();

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
  });

  it('Escape 关闭后焦点还给打开菜单的按钮', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole('button', { name: '打开菜单' });
    await user.click(opener);
    await screen.findByRole('dialog', { name: '游戏菜单' });

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});
