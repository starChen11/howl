import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { keyMoments } from './replay-evidence';

interface Visit {
  seq: number;
  initial: boolean;
  label: string;
  opener: HTMLButtonElement;
  tab: 'compare' | 'timeline';
  scrollY: number;
  listTop: number;
  panelTop: number;
}
const backLabel = (e: TimelineEntry) =>
  e.evidence?.kind === 'exile' ? '放逐记录' : e.evidence?.kind === 'ballot' ? '票型' : '原记录';

/** 快捷索引与完整时间线引用相同条目。跟随引用才产生返回路径。 */
export function useReplayNavigation(snapshot: ReplaySnapshot) {
  const timeline = snapshot.timeline;
  const { items, preferred } = useMemo(() => keyMoments(timeline), [timeline]);
  const [mobileTab, setMobileTab] = useState<'timeline' | 'compare'>('compare');
  const [selection, setSelection] = useState({ seq: preferred?.seq ?? 0, initial: true });
  const [visits, setVisits] = useState<Visit[]>([]);
  const workspace = useRef<HTMLDivElement>(null);
  const restore = useRef<Visit | null>(null);
  const focusNext = useRef(false);
  const current = timeline.find((e) => e.seq === selection.seq) ?? timeline.at(-1);
  const activeSeq = current?.seq ?? 0;
  const list = () => workspace.current?.querySelector<HTMLElement>('.replay-timeline__list');
  const panel = () => workspace.current?.querySelector<HTMLElement>('.replay-focus');
  const select = (seq: number, follow = false) => {
    if (!timeline.some((e) => e.seq === seq)) return;
    if (!follow) setVisits([]);
    focusNext.current = true;
    setSelection({ seq, initial: false });
    setMobileTab('compare');
  };
  const follow = (seq: number, trigger: HTMLButtonElement) => {
    if (!current) return;
    const visit = {
      seq: activeSeq,
      initial: selection.initial,
      label: backLabel(current),
      opener: trigger,
      tab: mobileTab,
      listTop: list()?.scrollTop ?? 0,
      panelTop: panel()?.scrollTop ?? 0,
      scrollY: window.scrollY,
    };
    setVisits((prev) => [...prev, visit]);
    select(seq, true);
  };
  const back = () => {
    const visit = visits.at(-1);
    if (!visit) return;
    restore.current = visit;
    setVisits(visits.slice(0, -1));
    setSelection({ seq: visit.seq, initial: visit.initial });
    setMobileTab(visit.tab);
  };
  const step = (delta: number) => {
    if (!current) return;
    const next = timeline[timeline.indexOf(current) + delta];
    if (next) select(next.seq);
  };
  useLayoutEffect(() => {
    const container = list(),
      box = panel(),
      visit = restore.current;
    if (visit) {
      restore.current = null;
      if (container) container.scrollTop = visit.listTop;
      if (box) box.scrollTop = visit.panelTop;
      const opener = visit.opener.isConnected
        ? visit.opener
        : [...(box?.querySelectorAll('button') ?? [])].find(
            (button) => button.textContent === visit.opener.textContent,
          );
      (opener ?? box)?.focus({ preventScroll: true });
      if (window.scrollY !== visit.scrollY) window.scrollTo(0, visit.scrollY);
      return;
    }
    const row = container?.querySelector<HTMLElement>('[data-replay-seq="' + activeSeq + '"]');
    if (row && container) {
      const rect = row.getBoundingClientRect(),
        outer = container.getBoundingClientRect();
      if (rect.top < outer.top || rect.bottom > outer.bottom) {
        const previous = row.previousElementSibling?.getBoundingClientRect();
        const start =
          previous && rect.top - previous.top < Math.min(90, outer.height / 3) ? previous : rect;
        container.scrollTop += start.top - outer.top - 4;
      }
    }
    if (!focusNext.current || !box) return;
    focusNext.current = false;
    box.scrollTop = 0;
    box.focus({ preventScroll: true });
    const rect = box.getBoundingClientRect();
    if (rect.top < 0 || rect.top + Math.min(rect.height, 260) > window.innerHeight)
      box.scrollIntoView?.({ block: 'start' });
  }, [selection, activeSeq, mobileTab]);
  return {
    items,
    activeSeq,
    current,
    selection,
    workspace,
    mobileTab,
    setMobileTab,
    select,
    step,
    follow,
    back,
    backLabel: visits.at(-1)?.label,
  };
}
