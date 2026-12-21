import { useLayoutEffect } from 'react';

/** 由牌桌持有，弹层关闭、焦点回到原操作后仍能拦住同一次按键和连击。 */
export function useDialogInput() {
  useLayoutEffect(() => {
    const held = new Set<string>();
    let touchPoint: { x: number; y: number } | undefined;
    let previous: { layer: string; touch: boolean; time: number; x: number; y: number } | undefined;
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onKey = (event: KeyboardEvent) => {
      previous = undefined;
      touchPoint = undefined;
      const key = event.key;
      if (key !== 'Enter' && key !== 'Escape' && key !== ' ') return;
      // 记事板的空格和换行属于输入。若按键始于关闭按钮，仍须先松键。
      const editing =
        key !== 'Escape' &&
        event.target instanceof Element &&
        event.target.closest('textarea, input[type="text"], [contenteditable="true"]');
      const inDialog = !editing && document.querySelector('[data-dialog-layer]') !== null;
      if (event.repeat && (held.has(key) || inDialog)) {
        stop(event);
        return;
      }
      if (inDialog) held.add(key);
      else held.delete(key);
    };
    const release = (event: KeyboardEvent) => held.delete(event.key);
    // WebKit 合成的 click 可能标为 mouse 且向附近控件偏移，保留原始指尖位置。
    const trackPointer = (event: PointerEvent) => {
      touchPoint =
        event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : undefined;
    };
    const onPointer = (event: MouseEvent) => {
      // detail=0 的键盘或辅助技术激活是独立操作。
      if (!event.detail || !(event.target instanceof Element)) {
        previous = undefined;
        return;
      }
      const layer = event.target.closest<HTMLElement>('[data-dialog-layer]')?.dataset.dialogLayer;
      const time = event.timeStamp;
      const touch = touchPoint !== undefined;
      const { x, y } = touchPoint ?? { x: event.clientX, y: event.clientY };
      if (previous && previous.layer !== layer && previous.touch === touch) {
        // 鼠标按浏览器的双击设置。部分触屏每击均为 1，仅保护弹层切换后原位附近的连点。
        const continued = touch
          ? time >= previous.time &&
            time - previous.time <= 350 &&
            Math.hypot(x - previous.x, y - previous.y) <= 18
          : event.detail > 1;
        if (continued) {
          // 连点从最后一击续算，坐标仍以关闭弹层时为准。
          if (event.type === 'click') previous.time = time;
          stop(event);
          return;
        }
      }
      if (event.type === 'click') previous = layer ? { layer, touch, time, x, y } : undefined;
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
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('pointerdown', trackPointer, true);
      window.removeEventListener('mousedown', onPointer, true);
      window.removeEventListener('click', onPointer, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
}
