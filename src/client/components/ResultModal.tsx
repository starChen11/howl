import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import type { KeyResult } from '../key-result';

function restoreBoardFocus(previous: Element | null) {
  const board = document.querySelector<HTMLElement>('.app:not([inert])');
  if (!board || document.querySelector('[role="alertdialog"]')) return;
  const underlying = board.querySelector<HTMLElement>('[role="dialog"]');
  const scope = underlying ?? board;
  if (
    previous instanceof HTMLElement &&
    scope.contains(previous) &&
    !previous.matches(':disabled')
  ) {
    previous.focus();
    if (document.activeElement === previous) return;
  }
  const fallback =
    underlying ??
    board.querySelector<HTMLElement>('#speech:not(:disabled)') ??
    board.querySelector<HTMLElement>('.app__footer button:enabled') ??
    board.querySelector<HTMLElement>('.app__menu-btn');
  fallback?.focus();
}

/** 关键结果的轻小说章节卡片弹窗（RFC-019 / RFC-032）。 */
export function ResultModal({ result, onClose }: { result: KeyResult; onClose: () => void }) {
  // 父组件每次轮询都会重建 onClose；自动收起的定时器不能因此反复重置。
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (result.tone !== 'info') return;
    const timer = setTimeout(() => closeRef.current(), 2_000);
    return () => clearTimeout(timer);
  }, [result.seq, result.tone]);

  // 结果层只有一个操作。挂到对局外，底下的整个牌桌（包括已开的菜单）由 inert 隔离。
  const confirm = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = confirm.current;
    if (!button) return;
    const previous = document.activeElement;
    const dialog = button.closest('[role="alertdialog"]');
    const refocus = () => {
      if (!dialog?.contains(document.activeElement)) button.focus();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Escape') closeRef.current();
        else button.focus();
      } else if (!(event.target instanceof Node) || !dialog?.contains(event.target)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        button.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', refocus, true);
    button.focus();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', refocus, true);
      // 等本次提交移除 inert，且不从刚打开的另一张结果卡抢焦点。
      queueMicrotask(() => restoreBoardFocus(previous));
    };
  }, []);

  const eyebrow =
    result.tone === 'danger' ? '局势告警' : result.tone === 'good' ? '局势进展' : '章节播报';

  return createPortal(
    <div
      className="result-modal__backdrop"
      role="presentation"
      data-dialog-layer={`result-${result.seq}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && result.tone === 'info') onClose();
        else confirm.current?.focus({ preventScroll: true });
      }}
    >
      <section
        className={`result-modal result-modal--${result.tone}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="result-modal-title"
        aria-describedby="result-modal-body"
      >
        <p className="result-modal__eyebrow">{eyebrow}</p>
        <h2 id="result-modal-title" className="result-modal__title">
          {result.title}
        </h2>
        <p id="result-modal-body" className="result-modal__body">
          {result.body}
        </p>
        <button type="button" className="button button--primary" ref={confirm} onClick={onClose}>
          知道了
        </button>
        {result.tone === 'info' ? (
          <div className="result-modal__progress" aria-hidden="true">
            <span className="result-modal__progress-bar" />
          </div>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}
