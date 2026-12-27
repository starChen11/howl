import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { SpeechLine } from '../app-helpers';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import {
  outsideList,
  readingPosition,
  restoreReading,
  revealHistory,
  type FeedPosition,
} from '../feed-position';
import { useHistoryOrigin } from '../use-history-origin';
import { CharacterAvatar } from './CharacterAvatar';
import '../styles/speech.css';

export type { SpeechLine };

type Tab = 'public' | 'wolf';
export const MobileJournal = createContext<'open' | 'closed' | null>(null);

/** 发言流与讨论记录。只在用户已经读到底部时跟随新发言。 */
export function SpeechFeed({
  lines,
  wolfLines = [],
  wolfActive = false,
  spectator = false,
  jump,
  onRead,
  thinkingSeat = null,
  streamError = false,
  characters,
}: {
  lines: SpeechLine[];
  /** 当前玩家可见的狼队讨论；只有狼会传，非狼为空。 */
  wolfLines?: SpeechLine[];
  /** 当前是否处于狼队讨论阶段；白天要自动回到公开发言。 */
  wolfActive?: boolean;
  spectator?: boolean;
  /** 每次从公开事件跳转都是一次请求，允许连续两次选中同一条。 */
  jump?: { seq: number } | null;
  /** 用户主动要求阅读正文。轮询、思考和自动切换频道都不改变当前打开的身份卡。 */
  onRead?: () => void;
  /** 当前正在思考发言的席位号（UI-5 / F18）；非思考态为 null。 */
  thinkingSeat?: number | null;
  /** SSE 流异常时的可见回退提示（UI-5）。 */
  streamError?: boolean;
  /** 9 位萌系角色映射（可选，传入时每条记录展示角色迷你头像与装饰昵称）。 */
  characters?: CharacterAssignment;
}) {
  const [tab, setTab] = useState<Tab>('public');
  const mobile = useContext(MobileJournal);
  const [folded, setCollapsed] = useState(false);
  const collapsed = !mobile && folded;

  const manualTab = useRef(false);
  // 出局后只有本人主动查阅时才取一次狼聊，禁止后续私聊自动出现在观战画面上。
  const [privateThrough, setPrivateThrough] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (spectator || !wolfActive) {
      manualTab.current = false;
      setTab('public');
      setPrivateThrough(null);
    }
  }, [wolfActive, spectator]);

  useEffect(() => {
    if (wolfActive && !spectator && !manualTab.current && wolfLines.length > 0) setTab('wolf');
  }, [wolfActive, spectator, wolfLines.length]);

  const privateLines = spectator
    ? wolfLines.filter((line) => privateThrough !== null && line.id <= privateThrough)
    : wolfLines;
  const effectiveTab = tab === 'wolf' && privateLines.length === 0 ? 'public' : tab;
  const shown = effectiveTab === 'wolf' ? privateLines : lines;
  // 两个频道分别记位置和已读条数。位置为 null 时跟随末行。
  const positions = useRef<Record<Tab, FeedPosition | null>>({ public: null, wolf: null });
  const [readThrough, setReadThrough] = useState<Record<Tab, number | null>>({
    public: null,
    wolf: null,
  });
  const pendingJump = useRef<number | null>(null);
  const containerRef = useRef<HTMLOListElement>(null);
  const movingTo = useRef<HTMLElement | null>(null);
  const stopJump = () => {
    movingTo.current = null;
  };
  function finishJump(list: HTMLOListElement) {
    const target = movingTo.current;
    stopJump();
    if (!target || !list.contains(target) || document.activeElement !== list) return;
    // 换句会让部分浏览器在半路发出 scrollend，仍然要到原来选定的记录。
    if (outsideList(list, target))
      target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    positions.current.public = readingPosition(list);
  }
  const layout = useRef<{ width: number; height: number; top: number } | null>(null);
  const speechCount = shown.filter((line) => line.kind !== 'skip').length;
  const read = readThrough[effectiveTab];
  const newCount =
    read === null || (spectator && effectiveTab === 'wolf') ? 0 : Math.max(0, speechCount - read);
  const tail = shown.at(-1);
  const toggleLabel = collapsed ? `展开记录（${shown.length}）` : '收起记录';

  useLayoutEffect(() => {
    if (!jump) return;
    stopJump();
    pendingJump.current = jump.seq;
    manualTab.current = true;
    setTab('public');
    setCollapsed(false);
  }, [jump]);

  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list) return;
    // 同一批记录轮询重绘时不调整位置。真正换行、换频道或恢复展开才重新找字。
    const restore = () => {
      if (movingTo.current && list.contains(movingTo.current)) finishJump(list);
      else restoreReading(list, positions.current[effectiveTab]);
      layout.current = { width: list.clientWidth, height: list.clientHeight, top: list.scrollTop };
    };
    restore();
    if (typeof ResizeObserver === 'undefined') {
      layout.current = null;
      return;
    }
    const resize = new ResizeObserver(() => {
      const size = layout.current;
      if (size?.width !== list.clientWidth || size.height !== list.clientHeight) restore();
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [tail?.id, tail?.text, shown.length, collapsed, effectiveTab, mobile]);

  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list || pendingJump.current === null || effectiveTab !== 'public') return;
    const target = list.querySelector<HTMLElement>(
      `.feed__line[data-seq="${pendingJump.current}"]`,
    );
    // 正在播的原话由舞台定位。不能等它播完才突然滚走。
    pendingJump.current = null;
    if (!target) return;
    // 查到旧话后，即使目前一屏能装下，下一位开口也可能缩短列表。仍在看末条时才跟随。
    const fits = list.scrollHeight <= list.clientHeight;
    const follow = fits && target === list.lastElementChild;
    positions.current.public = follow
      ? null
      : fits && target !== list.firstElementChild
        ? { top: 0, mark: { seq: Number(target.dataset.seq), index: 0, y: 0 } }
        : readingPosition(list);
    setReadThrough((current) => ({ ...current, public: follow ? null : speechCount }));
    // 主动查找时先交还列表焦点，再移动列表和外层视窗。反过来，浏览器聚焦会中断平滑滚动。
    if (!list.closest('[inert]') && !document.querySelector('[data-dialog-layer]'))
      list.focus({ preventScroll: true });
    revealHistory(list);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    movingTo.current = reduce || fits || !outsideList(list, target) ? null : target;
    target.scrollIntoView?.({ block: 'center', behavior: reduce ? 'instant' : 'smooth' });
    if (reduce && !fits) positions.current.public = readingPosition(list);
  }, [shown, collapsed, effectiveTab, jump]);

  // 仅响应主动阅读。横屏收起会缩短主区，重开时还要把列表带回视野。
  // 事件更新和自动切换频道都不能改动外层滚动或抢走输入焦点。
  const [readRequest, setReadRequest] = useState(0);
  const origin = useHistoryOrigin(containerRef, read !== null, collapsed, readRequest, jump);
  function requestRead() {
    onRead?.();
    setReadRequest((request) => request + 1);
  }
  useLayoutEffect(() => {
    if (readRequest === 0) return;
    const list = containerRef.current;
    if (!list) return;
    revealHistory(list);
  }, [readRequest]);

  function selectTab(next: Tab) {
    requestRead();
    manualTab.current = true;
    setPrivateThrough(spectator && next === 'wolf' ? (wolfLines.at(-1)?.id ?? null) : null);
    setTab(next);
  }

  function remember(list: HTMLOListElement) {
    // 浏览器有时先发出布局裁切导致的 scroll，下一帧才报告新尺寸。
    // 恢复原字引起的滚动也不代表玩家主动回到末行。
    const size = layout.current;
    if (size) {
      if (
        size.width !== list.clientWidth ||
        size.height !== list.clientHeight ||
        size.top === list.scrollTop
      )
        return;
      size.top = list.scrollTop;
    }
    // 查旧话的首帧可能只离开末尾一像素，不能算作主动跟随末行。
    if (movingTo.current && movingTo.current !== list.lastElementChild) return;
    const atStart = list.scrollTop === 0 && positions.current[effectiveTab]?.top === 0;
    const bottom = !atStart && list.scrollHeight - list.scrollTop - list.clientHeight < 2;
    positions.current[effectiveTab] = bottom ? null : readingPosition(list);
    // 滚轮和翻页也能从舞台返回记录。已读条数可能没有变化。
    if (!bottom && origin.leftList()) setReadRequest((request) => request + 1);
    // 暂时移上舞台的尾行回来时不重复计数。
    setReadThrough((current) => {
      const count = bottom ? null : (current[effectiveTab] ?? speechCount);
      return current[effectiveTab] === count ? current : { ...current, [effectiveTab]: count };
    });
  }

  return (
    <section
      ref={origin.panel}
      className={`feed${collapsed ? ' feed--collapsed' : ''}`}
      aria-label="讨论内容"
      data-unread={newCount > 0}
      onPointerDownCapture={stopJump}
      onWheelCapture={stopJump}
      onKeyDownCapture={stopJump}
    >
      <div className="feed__head">
        <h2>讨论内容</h2>
        {collapsed || newCount === 0 ? null : (
          <button
            type="button"
            className="feed__new"
            onClick={(event) => {
              requestRead();
              positions.current[effectiveTab] = null;
              setReadThrough((current) => ({ ...current, [effectiveTab]: null }));
              const container = containerRef.current;
              if (!container) return;
              container.scrollTop = container.scrollHeight;
              // 仅把将被移除的入口上的焦点交给列表。到达新记录本身不抢焦点。
              if (event.currentTarget === document.activeElement) {
                container.focus({ preventScroll: true });
              }
            }}
          >
            有新发言 · {newCount} 条 ↓
          </button>
        )}
        {mobile ? null : (
          <button
            type="button"
            className="button feed__toggle"
            aria-expanded={!collapsed}
            aria-label={toggleLabel}
            onClick={() => {
              if (collapsed) requestRead();
              if (spectator) setTab('public');
              setCollapsed(!collapsed);
            }}
          >
            {toggleLabel}
          </button>
        )}
      </div>
      {collapsed ? null : (
        <>
          <div
            className="feed__tabs"
            role="tablist"
            data-private={wolfLines.length > 0}
            aria-label="讨论类型"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'public'}
              className={`feed__tab${effectiveTab === 'public' ? ' feed__tab--active' : ''}`}
              onClick={() => selectTab('public')}
            >
              公开发言
            </button>
            {wolfLines.length > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'wolf'}
                className={`feed__tab${effectiveTab === 'wolf' ? ' feed__tab--active' : ''}`}
                onClick={() => selectTab('wolf')}
              >
                狼队讨论 <span className="feed__tag feed__tag--wolf">仅狼可见</span>
              </button>
            ) : null}
          </div>
          <ol
            className="feed__list"
            ref={containerRef}
            tabIndex={0}
            aria-label={effectiveTab === 'wolf' ? '狼队发言记录' : '公开发言记录'}
            aria-live={effectiveTab === 'wolf' && spectator ? 'off' : 'polite'}
            onScrollEnd={(event) => finishJump(event.currentTarget)}
            onScroll={(event) => remember(event.currentTarget)}
            onKeyDown={(event) => {
              const mod = event.altKey || event.metaKey || event.ctrlKey || event.shiftKey;
              if (
                (event.key !== 'Home' && event.key !== 'End') ||
                mod ||
                event.defaultPrevented ||
                event.nativeEvent.isComposing ||
                event.keyCode === 229
              )
                return;
              // 列表到边后继续按键也只定位列表，避免滚动传到外层。
              event.preventDefault();
              setReadRequest((request) => request + 1);
              // 只差一像素就能显示整段时，仍须记住用户主动回到开头的选择。
              const list = event.currentTarget;
              const first = event.key === 'Home';
              positions.current[effectiveTab] = first ? { top: 0 } : null;
              list.scrollTop = first ? 0 : list.scrollHeight;
              setReadThrough((current) => ({
                ...current,
                [effectiveTab]: first ? (current[effectiveTab] ?? speechCount) : null,
              }));
            }}
          >
            {shown.map((line) => {
              if (line.kind === 'skip') {
                return (
                  <li key={line.id} className="feed__skip" data-seq={line.id} data-kind="skip">
                    {line.when === undefined ? null : (
                      <span className="feed__when">{line.when}</span>
                    )}
                    <span className="feed__skip-text">{line.text}</span>
                  </li>
                );
              }
              const character =
                characters === undefined ? undefined : characterForSeat(characters, line.seat);
              const author =
                line.speechSource === 'system'
                  ? '系统代发'
                  : line.speechSource === 'uncertain' || line.degraded
                    ? '来源存疑'
                    : character?.name;
              const tagClass = effectiveTab === 'wolf' ? 'feed__tag feed__tag--wolf' : 'feed__tag';
              return (
                <li
                  key={line.id}
                  className={`feed__line${line.id === jump?.seq ? ' feed__line--highlight' : ''}`}
                  data-seq={line.id}
                  data-char={character?.id}
                >
                  {character === undefined ? null : (
                    <CharacterAvatar seat={line.seat} character={character} size="xs" />
                  )}
                  {line.when === undefined ? null : <span className="feed__when">{line.when}</span>}
                  {line.tag === undefined ? null : <span className={tagClass}>{line.tag}</span>}
                  {effectiveTab === 'wolf' ? (
                    line.speechSource === 'system' ? (
                      <span className="feed__nick">系统提示</span>
                    ) : character ? (
                      <span className="feed__nick">{character.name}</span>
                    ) : null
                  ) : (
                    <span className="feed__seat">
                      {line.seat} 号
                      {author ? <span className="feed__nick"> · {author}</span> : null}
                    </span>
                  )}
                  <span className="feed__text">
                    {effectiveTab === 'wolf' && line.speechSource !== 'system'
                      ? `${line.seat} 号：${line.text}`
                      : line.text}
                  </span>
                  {line.degraded ? <span className="feed__degraded">（模型降级）</span> : null}
                </li>
              );
            })}
            {shown.length === 0 ? (
              <li className="feed__empty">
                {effectiveTab === 'wolf' ? '狼队还没有讨论。' : '还没有人发言。'}
              </li>
            ) : null}
          </ol>
        </>
      )}
      {thinkingSeat === null || mobile === 'closed' ? null : (
        <p className="feed__thinking" aria-live="polite">
          <span className="feed__thinking-dot" aria-hidden="true" />
          <span>{thinkingSeat} 号正在思考…</span>
        </p>
      )}
      {streamError && mobile !== 'closed' ? (
        <p className="feed__thinking feed__thinking--error" aria-live="polite">
          实时连接出现波动，正在自动同步最新发言…
        </p>
      ) : null}
    </section>
  );
}
