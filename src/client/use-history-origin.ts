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
  const away = useRef(false);
  const keep = useRef(false);
  useLayoutEffect(() => {
    away.current = false;
  }, [reading, collapsed, request, jump]);

  // 舞台、思考提示与记录在同一列渲染。只在空闲时决定下次从哪边展开。
  useLayoutEffect(() => {
    const list = ref.current;
    const area = list?.closest('.app__main');
    if (!list || !area) {
      keep.current = false;
      return;
    }
    const stage = list.parentElement?.previousElementSibling;
    if (!stage?.matches(playing)) keep.current = reading && !away.current;
    area.toggleAttribute(
      'data-resume-history',
      keep.current && stage?.matches('.galgame-stage') === true,
    );
  });

  useLayoutEffect(() => {
    const list = ref.current;
    const area = list?.closest('.app__main');
    if (!list || !area) return;
    const remember = () => {
      if (!list.parentElement?.previousElementSibling?.matches(playing)) return;
      const outer = area.getBoundingClientRect();
      const inner = list.getBoundingClientRect();
      away.current = inner.top >= outer.bottom - 1 || inner.bottom <= outer.top + 1;
    };
    area.addEventListener('scroll', remember, { passive: true });
    return () => {
      area.removeEventListener('scroll', remember);
      area.removeAttribute('data-resume-history');
    };
  }, [ref, collapsed]);
}
