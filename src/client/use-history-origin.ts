import { type RefObject, useLayoutEffect, useRef } from 'react';

const playing = '.galgame-stage:not(.voice-stage--idle)';

/** 空档后从记录上方展开舞台。主动滚回台词后，则继续看发言人。 */
export function useHistoryOrigin(
  ref: RefObject<HTMLOListElement | null>,
  reading: boolean,
  collapsed: boolean,
  request: number,
  jump?: { seq: number } | null,
) {
  const panel = useRef<HTMLElement>(null);
  const away = useRef(false);
  const keep = useRef(false);
  useLayoutEffect(() => {
    away.current = false;
  }, [reading, collapsed, request, jump]);

  // 折叠时列表已经卸载，保留面板入口。空档期间由最近的阅读选择决定从哪边展开。
  useLayoutEffect(() => {
    const feed = panel.current;
    const area = feed?.closest('.app__main');
    if (!feed || !area) return;
    const stage = feed.previousElementSibling;
    const expanded = stage?.matches('.galgame-stage') === true;
    if (collapsed || !stage?.matches(playing))
      keep.current = !collapsed && reading && !away.current;
    area.toggleAttribute('data-resume-history', keep.current && expanded);
    area.toggleAttribute('data-folded-stage', collapsed && expanded);
  });

  useLayoutEffect(() => {
    const feed = panel.current;
    const area = feed?.closest('.app__main');
    if (!feed || !area) return;
    const remember = () => {
      const list = ref.current;
      if (!list || !feed.previousElementSibling?.matches(playing)) return;
      const outer = area.getBoundingClientRect();
      const inner = list.getBoundingClientRect();
      away.current = inner.top >= outer.bottom - 1 || inner.bottom <= outer.top + 1;
    };
    area.addEventListener('scroll', remember, { passive: true });
    return () => {
      area.removeEventListener('scroll', remember);
      area.removeAttribute('data-resume-history');
      area.removeAttribute('data-folded-stage');
    };
  }, [ref]);
  return { panel, leftList: () => away.current };
}
