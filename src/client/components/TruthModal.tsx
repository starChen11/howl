import { useEffect, useRef } from 'react';

import type { TruthView } from '@shared/truth';

import type { CharacterAssignment } from '../characters/roster';
import { TruthViewPanel } from './TruthViewPanel';

/**
 * 观战真相浮层抽屉（RFC-033 §2.5 / AC-11）。
 *
 * - 使用独立 `role="dialog" aria-modal="true"` 浮层，不再撑爆 `.app__footer`；
 * - 打开时初始聚焦对话框，Tab / Shift+Tab 焦点陷阱不逃逸，Escape 关闭并归还焦点。
 */
export function TruthModal({
  open,
  truthData,
  characters,
  onClose,
}: {
  open: boolean;
  truthData: TruthView | null;
  characters?: CharacterAssignment;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const active = open && truthData !== null;

  useEffect(() => {
    if (!active) {
      const previous = restoreFocus.current;
      restoreFocus.current = null;
      if (previous !== null && previous.isConnected) previous.focus();
      return;
    }
    const focused = document.activeElement;
    restoreFocus.current = focused instanceof HTMLElement ? focused : null;
    dialogRef.current?.focus();
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (dialogRef.current?.closest('[inert]')) return;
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
  }, [active, onClose]);

  if (!active) return null;

  return (
    <div
      className="truth-modal__backdrop"
      data-dialog-layer="truth"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="truth-modal"
        role="dialog"
        aria-modal="true"
        aria-label="真相视图"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="truth-modal__header">
          <div>
            <p className="truth-modal__eyebrow">观战专属视角</p>
            <h2>真相视图</h2>
          </div>
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="truth-modal__body">
          <TruthViewPanel
            truthData={truthData}
            {...(characters === undefined ? {} : { characters })}
          />
        </div>
      </section>
    </div>
  );
}
