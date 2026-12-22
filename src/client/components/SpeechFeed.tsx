import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 发言流 / 讨论记录（RFC-012 §2.1 / §4；RFC-022；RFC-033 升级带角色头像与防重复展示）。
 *
 * 滚动跟随只在用户已经在底部时启用；否则会把正在往上翻的人顶走。
 */
export interface SpeechLine {
  id: number;
  seat: number;
  text: string;
  degraded?: boolean;
  /** 阶段标签，例如「竞选发言」。普通白天发言不显示。 */
  tag?: string;
  /** 这条消息发生的第几天/第几夜。 */
  when?: string;
}

type Tab = 'public' | 'wolf';

export function SpeechFeed({
  lines,
  wolfLines = [],
  wolfActive = false,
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
  const [collapsed, setCollapsed] = useState(false);
  const manualTab = useRef(false);

  useEffect(() => {
    if (!wolfActive) {
      manualTab.current = false;
      setTab('public');
      return;
    }
    if (!manualTab.current && wolfLines.length > 0) setTab('wolf');
  }, [wolfActive, wolfLines.length]);

  const effectiveTab = tab === 'wolf' && wolfLines.length === 0 ? 'public' : tab;
  const shown = effectiveTab === 'wolf' ? wolfLines : lines;
  // 两个频道分别记位置和已读条数。位置为 null 时跟随末行。
  const positions = useRef<Record<Tab, number | null>>({ public: null, wolf: null });
  const [readThrough, setReadThrough] = useState<Record<Tab, number | null>>({
    public: null,
    wolf: null,
  });
  const pendingJump = useRef<number | null>(null);
  const containerRef = useRef<HTMLOListElement>(null);
  const listHeight = useRef<number | null>(null);
  const read = readThrough[effectiveTab];
  const newCount = read === null ? 0 : Math.max(0, shown.length - read);
  const tail = shown.at(-1);

  useLayoutEffect(() => {
    if (!jump) return;
    pendingJump.current = jump.seq;
    manualTab.current = true;
    setTab('public');
    setCollapsed(false);
  }, [jump]);

  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list) return;
    const top = positions.current[effectiveTab];
    if (top !== null) list.scrollTop = top;
    if (typeof ResizeObserver === 'undefined') return;
    // 手机地址栏和二次确认会改变可读高度，只有正在跟随的人需要继续看末行。
    listHeight.current = list.clientHeight;
    const resize = new ResizeObserver(() => {
      listHeight.current = list.clientHeight;
      if (positions.current[effectiveTab] === null) list.scrollTop = list.scrollHeight;
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [collapsed, effectiveTab]);

  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list || pendingJump.current === null || effectiveTab !== 'public') return;
    const target = list.querySelector<HTMLElement>(`[data-seq="${pendingJump.current}"]`);
    if (!target) return;
    pendingJump.current = null;
    positions.current.public = list.scrollTop;
    setReadThrough((current) => ({ ...current, public: shown.length }));
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView?.({ block: 'center', behavior: reduce ? 'instant' : 'smooth' });
  }, [shown, collapsed, effectiveTab, jump]);

  useLayoutEffect(() => {
    // 轮询产生新数组，只有末条真正变化时才跟随，避免抢先于滚动事件复位。
    const list = containerRef.current;
    if (list && positions.current[effectiveTab] === null) list.scrollTop = list.scrollHeight;
  }, [tail?.id, tail?.text, shown.length, collapsed, effectiveTab]);

  // 仅响应主动阅读。横屏收起会缩短主区，重开时还要把列表带回视野。
  // 事件更新和自动切换频道都不能改动外层滚动或抢走输入焦点。
  const [readRequest, setReadRequest] = useState(0);
  function requestRead() {
    onRead?.();
    setReadRequest((request) => request + 1);
  }
  useLayoutEffect(() => {
    if (readRequest === 0) return;
    const list = containerRef.current;
    if (!list) return;
    const column = list.closest<HTMLElement>('.app__stage-col');
    const area = column?.clientHeight ? column : list.closest<HTMLElement>('.app__main');
    if (!area || area.scrollHeight <= area.clientHeight) return;

    // 能容纳整块时连同标题和实时提示一起露出，否则优先显示正文。
    // 只移动本栏，不让 scrollIntoView 滚动整页或列表内部。
    const panel = list.parentElement;
    const target = panel && panel.offsetHeight <= area.clientHeight ? panel : list;
    const box = target.getBoundingClientRect();
    const top = area.getBoundingClientRect().top + area.clientTop;
    const above = box.top - top;
    const below = box.bottom - (top + area.clientHeight);
    const atEnd = list.scrollHeight - list.clientHeight - list.scrollTop < 2;
    if (box.height > area.clientHeight) area.scrollTop += atEnd ? below : above;
    else if (above < 0) area.scrollTop += above;
    else if (below > 0) area.scrollTop += below;
  }, [readRequest]);

  function selectTab(next: Tab) {
    requestRead();
    manualTab.current = true;
    setTab(next);
  }

  function remember(list: HTMLOListElement) {
    // 收起确认时，浏览器可能先发出裁切导致的 scroll，下一帧才报告新高度。
    if (
      positions.current[effectiveTab] === null &&
      listHeight.current !== null &&
      listHeight.current !== list.clientHeight
    )
      return;
    const atStart = list.scrollTop === 0 && positions.current[effectiveTab] === 0;
    const bottom = !atStart && list.scrollHeight - list.scrollTop - list.clientHeight < 2;
    positions.current[effectiveTab] = bottom ? null : list.scrollTop;
    // 暂时移上舞台的尾行回来时不重复计数。
    setReadThrough((current) => {
      const count = bottom ? null : (current[effectiveTab] ?? shown.length);
      return current[effectiveTab] === count ? current : { ...current, [effectiveTab]: count };
    });
  }

  return (
    <section className={`feed${collapsed ? ' feed--collapsed' : ''}`} aria-label="讨论内容">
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
        <button
          type="button"
          className="button feed__toggle"
          aria-expanded={!collapsed}
          onClick={() => {
            if (collapsed) requestRead();
            setCollapsed(!collapsed);
          }}
        >
          {collapsed ? `展开记录（${shown.length}）` : '收起记录'}
        </button>
      </div>
      {collapsed ? null : (
        <>
          <div className="feed__tabs" role="tablist" aria-label="讨论类型">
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
            aria-live="polite"
            onScroll={(event) => remember(event.currentTarget)}
            onKeyDown={(event) => {
              if (
                (event.key !== 'Home' && event.key !== 'End') ||
                event.altKey ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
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
              positions.current[effectiveTab] = first ? 0 : null;
              list.scrollTop = first ? 0 : list.scrollHeight;
              setReadThrough((current) => ({
                ...current,
                [effectiveTab]: first ? (current[effectiveTab] ?? shown.length) : null,
              }));
            }}
          >
            {shown.map((line) => {
              const character =
                characters === undefined ? undefined : characterForSeat(characters, line.seat);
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
                  {line.tag === undefined ? null : (
                    <span
                      className={`feed__tag${effectiveTab === 'wolf' ? ' feed__tag--wolf' : ''}`}
                    >
                      {line.tag}
                    </span>
                  )}
                  {effectiveTab === 'wolf' ? (
                    character === undefined ? null : (
                      <span className="feed__nick">{character.name}</span>
                    )
                  ) : (
                    <span className="feed__seat">
                      {line.seat} 号
                      {character === undefined ? null : (
                        <span className="feed__nick"> · {character.name}</span>
                      )}
                    </span>
                  )}
                  <span className="feed__text">
                    {effectiveTab === 'wolf' ? `${line.seat} 号：${line.text}` : line.text}
                  </span>
                  {line.degraded === true ? (
                    <span className="feed__degraded">（模型降级）</span>
                  ) : null}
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
      {thinkingSeat === null ? null : (
        <p className="feed__thinking" aria-live="polite">
          <span className="feed__thinking-dot" aria-hidden="true" />
          <span>{thinkingSeat} 号正在思考…</span>
        </p>
      )}
      {streamError ? (
        <p className="feed__thinking feed__thinking--error" aria-live="polite">
          实时连接出现波动，正在自动同步最新发言…
        </p>
      ) : null}
    </section>
  );
}
