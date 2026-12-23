import { useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';

/** 位置只写在席位条上。scroll 事件也会由代码触发，不能据此认定玩家正在翻看。 */
export function useSeatFollow(speaker: number | null) {
  const strip = useRef<HTMLUListElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const seekEnd = useRef(false);
  const [manual, setManual] = useState(false);
  const [scrollable, setScrollable] = useState(false);

  useLayoutEffect(() => {
    const list = strip.current;
    if (!list) return;

    function align(node: HTMLUListElement) {
      const limit = node.scrollWidth - node.clientWidth;
      setScrollable(limit > 0);
      // 首次 End 会同时出现“回到当前”。等按钮占位后按新的可见宽度定位末席。
      if (manual && seekEnd.current) {
        node.scrollLeft = limit;
        seekEnd.current = false;
      }
      if (manual || speaker === null || limit <= 0) return;
      const seat = node.querySelector<HTMLElement>(`[data-seat="${speaker}"]`);
      if (!seat) return;
      const center = seat.offsetLeft + (seat.offsetWidth - node.clientWidth) / 2;
      // 只差不到一席即可贴边时，保留完整首席或末席，避免两边各剩半张脸。
      const edge = Math.min(seat.offsetWidth, limit / 2);
      node.scrollLeft = center < edge ? 0 : center > limit - edge ? limit : center;
    }

    align(list);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => align(list));
    observer.observe(list);
    return () => observer.disconnect();
  }, [speaker, manual]);

  const handlers: HTMLAttributes<HTMLUListElement> = {
    tabIndex: scrollable ? 0 : -1,
    onKeyDown(event) {
      if (
        !scrollable ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.nativeEvent.isComposing ||
        event.defaultPrevented
      )
        return;
      const list = event.currentTarget;
      const step = list.firstElementChild?.clientWidth ?? 0;
      const limit = list.scrollWidth - list.clientWidth;
      const offsets: Partial<Record<string, number>> = {
        ArrowLeft: list.scrollLeft - step,
        ArrowRight: list.scrollLeft + step,
        Home: 0,
        End: limit,
      };
      const offset = offsets[event.key];
      if (offset === undefined) return;
      event.preventDefault();
      seekEnd.current = !manual && offset >= limit;
      setManual(true);
      list.scrollLeft = Math.max(0, Math.min(offset, limit));
    },
    onWheel({ deltaX, deltaY, shiftKey, ctrlKey }) {
      if (scrollable && !ctrlKey && (deltaX || (shiftKey && deltaY))) setManual(true);
    },
    // 触屏保留原生惯性滑动。轻点、纵向滑动或双指缩放不暂停。
    onTouchStart({ touches }) {
      const first = touches[0];
      touch.current = touches.length === 1 && first ? { x: first.clientX, y: first.clientY } : null;
    },
    onTouchMove({ touches }) {
      const start = touch.current;
      const point = touches[0];
      if (!scrollable || !start || !point || touches.length !== 1) return;
      if (Math.abs(point.clientX - start.x) > Math.abs(point.clientY - start.y)) {
        setManual(true);
      }
    },
    onPointerDown(event) {
      if (!scrollable || event.pointerType !== 'mouse' || event.button !== 0) return;
      const list = event.currentTarget;
      list.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, left: list.scrollLeft };
    },
    onPointerMove(event) {
      const origin = drag.current;
      if (!origin || event.pointerType !== 'mouse' || event.buttons !== 1) return;
      const shift = origin.x - event.clientX;
      if (Math.abs(shift) < 3) return;
      setManual(true);
      event.currentTarget.scrollLeft = origin.left + shift;
    },
    onLostPointerCapture() {
      drag.current = null;
    },
  };

  function resume() {
    strip.current?.focus({ preventScroll: true });
    setManual(false);
  }

  return { strip, handlers, paused: manual && scrollable, resume };
}
