import { useEffect, useRef } from 'react';

import type { KeyResult } from '../key-result';

/** 关键结果的轻小说章节卡片弹窗（RFC-019 / RFC-032）。 */
export function ResultModal({ result, onClose }: { result: KeyResult; onClose: () => void }) {
  // 父组件每次轮询都会重建 onClose；自动收起的定时器不能因此反复重置。
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (result.tone !== 'info') return;
    const timer = setTimeout(() => closeRef.current(), 2_000);
    return () => clearTimeout(timer);
  }, [result.seq, result.tone]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, []);

  const eyebrow =
    result.tone === 'danger' ? '局势告警' : result.tone === 'good' ? '局势进展' : '章节播报';

  return (
    <div className="result-modal__backdrop" role="presentation" onClick={onClose}>
      <section
        className={`result-modal result-modal--${result.tone}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="result-modal-title"
        aria-describedby="result-modal-body"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="result-modal__eyebrow">{eyebrow}</p>
        <h2 id="result-modal-title" className="result-modal__title">
          {result.title}
        </h2>
        <p id="result-modal-body" className="result-modal__body">
          {result.body}
        </p>
        <button type="button" className="button button--primary" autoFocus onClick={onClose}>
          知道了
        </button>
        {result.tone === 'info' ? (
          <div className="result-modal__progress" aria-hidden="true">
            <span className="result-modal__progress-bar" />
          </div>
        ) : null}
      </section>
    </div>
  );
}
