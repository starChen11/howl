import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SpeechInput } from '@client/components/SpeechInput';
import { useDialogInput } from '@client/use-dialog-input';

afterEach(cleanup);

function Actions({ onAdvance }: { onAdvance: () => void }) {
  useDialogInput();
  return (
    <>
      <form onSubmit={(event) => event.preventDefault()}>
        <input aria-label="狼聊" />
        <button type="submit">说</button>
      </form>
      <textarea aria-label="草稿" />
      <button type="button" onKeyDown={onAdvance} onClick={onAdvance}>
        <span>确认</span>
      </button>
    </>
  );
}

describe('牌桌共用按键（C-358）', () => {
  it('按 Esc 显示键盘焦点提示，改用指针或离开牌桌时撤下提示', () => {
    const { unmount } = render(<Actions onAdvance={() => undefined} />);
    const input = screen.getByLabelText('狼聊');
    const hint = () => document.documentElement.hasAttribute('data-board-keyboard');
    expect(hint()).toBe(false);
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(hint()).toBe(false);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(hint()).toBe(true);
    fireEvent.pointerDown(input);
    expect(hint()).toBe(false);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(hint()).toBe(true);
    unmount();
    expect(hint()).toBe(false);
  });

  for (const key of ['Enter', ' ']) {
    it(`按钮拦住 ${key} 连发和选字，按钮自己的快捷键也不能先执行`, () => {
      const advance = vi.fn();
      render(<Actions onAdvance={advance} />);
      const button = screen.getByRole('button', { name: '确认' });
      for (const extra of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
        expect(fireEvent.keyDown(button, { key, ...extra })).toBe(false);
        fireEvent.keyUp(button, { key });
      }
      expect(advance).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(button, { key })).toBe(true);
      expect(advance).toHaveBeenCalledTimes(1);
      fireEvent.keyUp(button, { key });
      fireEvent.click(button, { detail: 0 });
      expect(advance).toHaveBeenCalledTimes(2);
    });
  }

  it('单独挂载发言表单也阻止按钮连发和选字，正常回车仍可提交', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const skip = vi.fn();
    render(<SpeechInput remaining={60} onSubmit={submit} onSkip={skip} />);
    await user.type(screen.getByLabelText('你的发言'), '换我说了');
    for (const name of ['发言', '过']) {
      const button = screen.getByRole('button', { name });
      button.focus();
      for (const key of ['Enter', ' ']) {
        for (const extra of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
          expect(fireEvent.keyDown(button, { key, ...extra })).toBe(false);
          fireEvent.keyUp(button, { key });
        }
      }
    }
    expect(submit).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    screen.getByRole('button', { name: '发言' }).focus();
    await user.keyboard('{Enter}');
    expect(submit).toHaveBeenCalledExactlyOnceWith('换我说了');
  });

  it('跨焦点连发不能隐式提交单行表单，允许编辑、切换焦点和重新按键', async () => {
    const user = userEvent.setup();
    render(<Actions onAdvance={() => undefined} />);
    const input = screen.getByLabelText<HTMLInputElement>('狼聊');
    const notes = screen.getByLabelText('草稿');
    await user.type(input, '先等等');
    expect(fireEvent.keyDown(input, { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyUp(input, { key: 'Enter' });
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(input, { key: ' ', repeat: true })).toBe(true);
    expect(fireEvent.keyDown(notes, { key: 'Enter', repeat: true, shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(notes, { key: 'Enter', isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(notes, { key: 'Tab', repeat: true })).toBe(true);
    expect(input.value).toBe('先等等');
  });
});
