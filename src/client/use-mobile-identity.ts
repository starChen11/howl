import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** 顶栏展开的是同一张身份卡。打开卡片不暂停牌局，也不重建正在读的记录。 */
export function useMobileIdentity() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);

  const hide = useCallback(() => setOpen(false), []);
  const close = useCallback(() => {
    hide();
    trigger.current?.focus({ preventScroll: true });
  }, [hide]);

  useLayoutEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia?.('(min-width: 1024px)');
    if (desktop?.matches) {
      hide();
      return;
    }
    const card = panel.current;
    if (card && !card.closest('[inert]')) {
      // 查验结果在卡片末尾，只在本人打开时定位。轮询不能重置读到的位置。
      card.scrollTop = card.querySelector('.idcard__star-note') ? card.scrollHeight : 0;
      card.focus({ preventScroll: true });
      card.scrollIntoView?.({ behavior: 'instant', block: 'nearest' });
    }
    desktop?.addEventListener?.('change', hide);
    return () => desktop?.removeEventListener?.('change', hide);
  }, [open, hide]);

  function toggle(button: HTMLButtonElement) {
    trigger.current = button;
    if (open) close();
    else setOpen(true);
  }
  return { open, toggle, close, hide, panel };
}
