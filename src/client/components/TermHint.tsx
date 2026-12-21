import { useId, useState } from 'react';

import { TERMS } from '@shared/terms';

/** 同一组术语一次只显示一条解释。触摸新按钮未必触发旧按钮的 blur。 */
export function useTermHints() {
  return useState<{ id: string; source: 'hover' | 'focus' | 'click' | 'closed' } | null>(null);
}

/**
 * 术语解释（RFC-012 §2.2 / RFC-032）。
 *
 * 用 `aria-describedby` 而不是 `title`：`title` 在触屏与读屏上都拿不到。
 * 桌面悬停、键盘聚焦与点击开关互相协调，浮层气泡定位展示不撑跳文档流。
 */
export function TermHint({
  termKey,
  group,
  children,
}: {
  termKey: keyof typeof TERMS;
  group?: ReturnType<typeof useTermHints>;
  children: React.ReactNode;
}) {
  const id = useId();
  const standalone = useTermHints();
  const [active, select] = group ?? standalone;
  const open = active?.id === id && active.source !== 'closed';
  const term = TERMS[termKey];

  return (
    <span className="term">
      <button
        type="button"
        className="term__trigger"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        // 仅移动指针才切换悬停项。触屏的合成鼠标事件、Tab 自动滚动都可能让静止指针移入别的词。
        onPointerMove={(event) => {
          if (event.pointerType === 'touch') return;
          select((prev) => (prev?.id === id ? prev : { id, source: 'hover' }));
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'touch') return;
          select((prev) =>
            prev?.id === id && (prev.source === 'hover' || prev.source === 'closed') ? null : prev,
          );
        }}
        onFocus={() => {
          select((prev) =>
            prev?.id === id && prev.source === 'click' ? prev : { id, source: 'focus' },
          );
        }}
        onBlur={() => {
          select((prev) => (prev?.id === id ? null : prev));
        }}
        onClick={() => {
          select((prev) =>
            prev?.id === id && prev.source === 'click'
              ? { id, source: 'closed' }
              : { id, source: 'click' },
          );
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
