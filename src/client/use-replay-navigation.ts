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

/** 测量实际标题和对照卡，保留顶栏能放下的部分，给理由留两行。 */
function enterReplay(box: HTMLElement, previousY: number) {
  box.focus({ preventScroll: true });
  const detail = box.getBoundingClientRect();
  const reason = box.querySelector<HTMLElement>('.os-compare__bubble--os .os-compare__body');
  let bottom = detail.top + Math.min(detail.height, 260);
  if (reason) {
    const words = reason.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(reason).lineHeight) || words.height;
    bottom = words.top + Math.min(words.height, line * 2);
  }
  const fit = window.scrollY + Math.min(detail.top - 12, bottom + 16 - window.innerHeight);
  const target = Math.max(previousY, fit);
  if (Math.abs(window.scrollY - target) > 1) window.scrollTo({ top: target, behavior: 'instant' });
}

/** 快捷索引与完整时间线引用相同条目。跟随引用才产生返回路径。 */
export function useReplayNavigation(snapshot: ReplaySnapshot, initialCurtainOpen: boolean) {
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
  const [curtainOpen, setCurtainOpen] = useState(initialCurtainOpen);
  const timelineTab = useRef<HTMLButtonElement>(null);
  const beforeCurtain = useRef(0);
  const entering = useRef(false);
  const toggleCurtain = () => {
    if (curtainOpen) entering.current = true;
    else beforeCurtain.current = window.scrollY;
    setCurtainOpen(!curtainOpen);
  };
  // 只处理明确的谢幕切换。拷问、逐级返回、换视角和后台恢复沿用各自的焦点与读到的位置。
  useLayoutEffect(() => {
    if (curtainOpen || !entering.current) return;
    entering.current = false;
    const box = panel();
    // 从时间线重看时还给当前页签，避免为了聚焦某条记录而滚动列表。
    const tab = timelineTab.current;
    if (mobileTab === 'timeline' && tab?.getClientRects().length) {
      tab.focus({ preventScroll: true });
      if (window.scrollY !== beforeCurtain.current) window.scrollTo(0, beforeCurtain.current);
    } else if (box) enterReplay(box, beforeCurtain.current);
  }, [curtainOpen, mobileTab]);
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
    curtainOpen,
    timelineTab,
    toggleCurtain,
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
