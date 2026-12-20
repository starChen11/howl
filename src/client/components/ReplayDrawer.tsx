import { useEffect, useRef, type ReactNode } from 'react';

/**
 * 复盘无障碍模态抽屉（RFC-034 §2.2 / AC-5 / A11Y-1 / A11Y-2）。
 *
 * - `role="dialog" aria-modal="true"`；
 * - 打开时初始聚焦抽屉、Tab / Shift+Tab 焦点陷阱不逃逸、`Escape` 关闭并把焦点归还触发按钮。
 */
export function ReplayDrawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      const previous = restoreFocus.current;
      restoreFocus.current = null;
      if (previous !== null && previous.isConnected) previous.focus();
      return;
    }
    const active = document.activeElement;
    restoreFocus.current = active instanceof HTMLElement ? active : null;
    dialogRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (dialog === null) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      const leavingForward = current === last || current === dialog || !dialog.contains(current);
      const leavingBackward = current === first || current === dialog || !dialog.contains(current);
      if (event.shiftKey ? leavingBackward : leavingForward) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="replay__drawer-backdrop" onClick={onClose} role="presentation">
      <section
        className="replay__drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="replay__drawer-head">
          <h2>{title}</h2>
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="replay__drawer-body">{children}</div>
      </section>
    </div>
  );
}
