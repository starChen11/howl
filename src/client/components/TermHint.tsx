import { useId, useState } from 'react';

import { TERMS } from '@shared/terms';

/**
 * 术语解释（RFC-012 §2.2 / RFC-032）。
 *
 * 用 `aria-describedby` 而不是 `title`：`title` 在触屏与读屏上都拿不到。
 * 桌面悬停、键盘聚焦与点击开关互相协调，浮层气泡定位展示不撑跳文档流。
 */
export function TermHint({
  termKey,
  children,
}: {
  termKey: keyof typeof TERMS;
  children: React.ReactNode;
}) {
  const id = useId();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [clickOpen, setClickOpen] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const open = clickOpen || (hoverOpen && !suppressed);
  const term = TERMS[termKey];

  return (
    <span className="term">
      <button
        type="button"
        className="term__trigger"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onMouseEnter={() => {
          setSuppressed(false);
          setHoverOpen(true);
        }}
        onMouseLeave={() => {
          setHoverOpen(false);
          setSuppressed(false);
        }}
        onFocus={() => {
          setSuppressed(false);
          setHoverOpen(true);
        }}
        onBlur={() => {
          setHoverOpen(false);
          setClickOpen(false);
          setSuppressed(false);
        }}
        onClick={() => {
          if (clickOpen) {
            setClickOpen(false);
            setSuppressed(true);
          } else {
            setClickOpen(true);
            setSuppressed(false);
          }
        }}
      >
        {children}
      </button>
      {open ? (
        <span id={id} role="tooltip" className="term__hint">
          {term.label}：{term.definition}
        </span>
      ) : null}
    </span>
  );
}
