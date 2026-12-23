import { useLayoutEffect } from 'react';

/** Tab、指针或回合切换都能改变连发的目标，只有重新按键才能激活按钮。 */
export function isUnintendedActivation(event: KeyboardEvent): boolean {
  const { key, target, repeat } = event;
  if (key !== 'Enter' && key !== ' ') return false;
  const composing = event.isComposing || event.keyCode === 229;
  if (target instanceof HTMLButtonElement) return repeat || composing;
  // 狼聊等单行表单也能用回车隐式点击提交。选字、空格和多行编辑留给输入框。
  return (
    key === 'Enter' &&
    repeat &&
    !composing &&
    target instanceof HTMLInputElement &&
    target.type === 'text' &&
    target.form !== null
  );
}

/** 由牌桌持有，弹层关闭、焦点回到原操作后仍能拦住同一次按键和连击。 */
export function useDialogInput() {
  useLayoutEffect(() => {
    const held = new Map<string, EventTarget | null>();
    let touchPoint: { x: number; y: number } | undefined;
    let previous:
      { layer: string | undefined; touch: boolean; time: number; x: number; y: number } | undefined;
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // Firefox 在指针操作之后不会把 Esc 引起的聚焦判为 :focus-visible。
    // 只在用键盘导航时补足提示，下一次点按交还浏览器判断。
    const clearKeyboard = () => document.documentElement.removeAttribute('data-board-keyboard');
    const onKey = (event: KeyboardEvent) => {
      previous = undefined;
      touchPoint = undefined;
      if (isUnintendedActivation(event)) return stop(event);
      const key = event.key;
      if (key !== 'Tab' && key !== 'Enter' && key !== 'Escape' && key !== ' ') return;
      if (!event.repeat && !event.isComposing && event.keyCode !== 229) {
        document.documentElement.toggleAttribute('data-board-keyboard', true);
      }
      if (key === 'Tab') return;
      // 记事板允许连续输入空格和换行。离开原编辑区后，同一按键需先松开。
      const editing =
        key !== 'Escape' &&
        event.target instanceof Element &&
        event.target.closest('textarea, input[type="text"], [contenteditable="true"]');
      const inDialog = document.querySelector('[data-dialog-layer]') !== null;
      if (event.repeat) {
        if (editing && held.get(key) === event.target) return;
        if (inDialog || held.has(key)) stop(event);
        return;
      }
      if (inDialog) held.set(key, editing ? event.target : null);
      else held.delete(key);
    };
    const release = (event: KeyboardEvent) => held.delete(event.key);
    // WebKit 合成的 click 可能标为 mouse 且向附近控件偏移，保留原始指尖位置。
    const trackPointer = (event: PointerEvent) => {
      clearKeyboard();
      touchPoint =
        event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : undefined;
    };
    const onPointer = (event: MouseEvent) => {
      // detail=0 的键盘或辅助技术激活是独立操作。
      if (!event.detail || !(event.target instanceof Element)) {
        previous = undefined;
        return;
      }
      const layer =
        event.target.closest<HTMLElement>('[data-dialog-layer]')?.dataset.dialogLayer ??
        (event.target.closest('.journal__close, .idcard__mobile-close') ? 'panel' : undefined);
      const time = event.timeStamp;
      const touch = touchPoint !== undefined;
      const { x, y } = touchPoint ?? { x: event.clientX, y: event.clientY };
      // 投票和重查后可能立即重建同一张选票。此时没有弹层切换，也不能
      // 让同一次双击的后半段落到重新出现的按钮上。
      if (
        previous &&
        (previous.layer === undefined || previous.layer !== layer) &&
        previous.touch === touch
      ) {
        // 鼠标按浏览器的双击设置。部分触屏每击均为 1，按原始触点保护原位附近的连点。
        const continued = touch
          ? time >= previous.time &&
            time - previous.time <= 350 &&
            Math.hypot(x - previous.x, y - previous.y) <= 18
          : event.detail > 1;
        if (continued) {
          // 连点从最后一击续算，坐标仍以第一次操作为准。
          if (event.type === 'click') previous.time = time;
          stop(event);
          return;
        }
      }
      if (event.type === 'click') {
        const ballot = event.target.closest('[data-ballot-actions] button:enabled');
        previous = layer || ballot ? { layer, touch, time, x, y } : undefined;
      }
    };
    const reset = () => {
      held.clear();
      previous = undefined;
      touchPoint = undefined;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('pointerdown', trackPointer, true);
    window.addEventListener('mousedown', onPointer, true);
    window.addEventListener('click', onPointer, true);
    window.addEventListener('blur', reset);
    return () => {
      clearKeyboard();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('pointerdown', trackPointer, true);
      window.removeEventListener('mousedown', onPointer, true);
      window.removeEventListener('click', onPointer, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
}
