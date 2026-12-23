import { type RefObject, useLayoutEffect, useRef } from 'react';

import { revealHistory, showsLine } from './feed-position';

// WebKit 的 scroll 通知可能迟于播报结束。布局收起前再读取一次真实位置。
export const BEFORE_STAGE_HIDE = 'howl:before-stage-hide';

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
  const viewingCard = useRef(false);
  const previous = useRef<string | null>(null);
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
    const identity = area.classList.contains('app__main--identity');
    if (identity && !viewingCard.current) away.current = true;
    viewingCard.current = identity;
    // 直接换人时主区可能短暂缩矮，挤走正在读的正文。回到舞台顶端后即使
    // WebKit 还没派发滚动事件，也不把玩家拉回记录。
    const seq = stage?.getAttribute('data-seq') ?? null;
    const changed = previous.current !== null && seq !== null && previous.current !== seq;
    previous.current = seq;
    if (changed && reading && !away.current) {
      // 上一句进入历史时，新增提醒可能在同一帧的下一次布局里挤低首行。
      // 等本次更新全部提交后再量一次。已经滚回舞台或改看身份时保持原位。
      queueMicrotask(() => {
        const list = ref.current;
        if (
          list &&
          previous.current === seq &&
          !away.current &&
          area.scrollTop > 1 &&
          !showsLine(list, area.getBoundingClientRect())
        )
          revealHistory(list);
      });
    }
    if (collapsed || !stage?.matches(playing))
      keep.current = !collapsed && reading && !away.current;
    const resume = keep.current && (expanded || identity);
    if (area.hasAttribute('data-resume-history') !== resume) {
      // WebKit 在切换容器布局时可能重置尺寸没变的内层列表，ResizeObserver 不会再通知。
      const list = ref.current;
      const top = list?.scrollTop;
      area.toggleAttribute('data-resume-history', resume);
      if (list && top && list.scrollTop === 0) list.scrollTop = top;
    }
    area.toggleAttribute('data-folded-stage', collapsed && (expanded || identity));
  });

  useLayoutEffect(() => {
    const feed = panel.current;
    const area = feed?.closest('.app__main');
    if (!feed || !area) return;
    const remember = () => {
      const list = ref.current;
      if (!list || (!viewingCard.current && !feed.previousElementSibling?.matches(playing))) return;
      // 滚回播报开头时，较高的屏幕可能仍露出列表的一点边缘。
      const end = area.scrollHeight - area.clientHeight;
      const reverse = area.hasAttribute('data-resume-history');
      const fromStart = area.scrollTop + (reverse ? end : 0);
      away.current = (end > 1 && fromStart <= 1) || !showsLine(list, area.getBoundingClientRect());
    };
    area.addEventListener('scroll', remember, { passive: true });
    area.addEventListener(BEFORE_STAGE_HIDE, remember);
    return () => {
      area.removeEventListener('scroll', remember);
      area.removeEventListener(BEFORE_STAGE_HIDE, remember);
      area.removeAttribute('data-resume-history');
      area.removeAttribute('data-folded-stage');
    };
  }, [ref]);
  return { panel, leftList: () => away.current };
}
