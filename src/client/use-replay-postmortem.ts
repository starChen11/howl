import { useLayoutEffect, useRef, useState } from 'react';

/** 面板只在第一次打开时挂载。保留提问、播报去重和返回位置。 */
export function useReplayPostmortem() {
  const [started, setStarted] = useState(false);
  const [visible, setVisible] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const origin = useRef<{
    button: HTMLButtonElement;
    top: number;
    list: HTMLElement | null;
    listTop: number;
  } | null>(null);
  function focusPanel() {
    const host = bar.current;
    const section = host?.querySelector<HTMLElement>('.postmortem');
    if (!host || !section) return;
    const control = section.querySelector<HTMLElement>(
      'button:not(:disabled),textarea:not(:disabled),input:not(:disabled)',
    );
    (control ?? section).focus({ preventScroll: true });
    host.scrollTop = 0;
    host.scrollIntoView?.({ block: 'center' });
    const rect = control?.getBoundingClientRect(),
      outer = host.getBoundingClientRect();
    if (rect && (rect.top < outer.top || rect.bottom > outer.bottom))
      control?.scrollIntoView?.({ block: 'nearest' });
  }
  function open(button: HTMLButtonElement) {
    const list =
      bar.current?.closest('.replay')?.querySelector<HTMLElement>('.replay-timeline__list') ?? null;
    origin.current = { button, top: window.scrollY, list, listTop: list?.scrollTop ?? 0 };
    if (visible) {
      focusPanel();
      return;
    }
    setStarted(true);
    setVisible(true);
  }
  useLayoutEffect(() => {
    if (visible) {
      focusPanel();
      return;
    }
    const saved = origin.current;
    if (!saved) return;
    origin.current = null;
    if (saved.list) saved.list.scrollTop = saved.listTop;
    saved.button.focus({ preventScroll: true });
    if (window.scrollY !== saved.top) window.scrollTo(0, saved.top);
  }, [visible]);
  return { bar, started, visible, open, close: () => setVisible(false) };
}
