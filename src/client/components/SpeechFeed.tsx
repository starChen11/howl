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

export function SpeechFeed({
  lines,
  wolfLines = [],
  wolfActive = false,
  jump,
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
  /** 当前正在思考发言的席位号（UI-5 / F18）；非思考态为 null。 */
  thinkingSeat?: number | null;
  /** SSE 流异常时的可见回退提示（UI-5）。 */
  streamError?: boolean;
  /** 9 位萌系角色映射（可选，传入时每条记录展示角色迷你头像与装饰昵称）。 */
  characters?: CharacterAssignment;
}) {
  const [tab, setTab] = useState<'public' | 'wolf'>('public');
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
  const savedTop = useRef<number | null>(null);
  const pendingJump = useRef<number | null>(null);
  const containerRef = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const listHeight = useRef<number | null>(null);
  // 以离开列表底部时的记录数为准，播报期间暂时移走的尾行回到列表时不重复计数。
  const [readThrough, setReadThrough] = useState<number | null>(null);
  const newCount = readThrough === null ? 0 : Math.max(0, shown.length - readThrough);
  const tail = shown.at(-1);

  useLayoutEffect(() => {
    if (!jump) return;
    savedTop.current = null;
    pendingJump.current = jump.seq;
    manualTab.current = true;
    setTab('public');
    setCollapsed(false);
  }, [jump]);

  useLayoutEffect(() => {
    if (collapsed || savedTop.current === null) return;
    const list = containerRef.current;
    if (list && !following.current) list.scrollTop = savedTop.current;
    savedTop.current = null;
  }, [collapsed]);

  useLayoutEffect(() => {
    if (pendingJump.current === null || effectiveTab !== 'public') return;
    const target = containerRef.current?.querySelector<HTMLElement>(
      `[data-seq="${pendingJump.current}"]`,
    );
    if (!target) return;
    pendingJump.current = null;
    following.current = false;
    setReadThrough(shown.length);
    target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [shown, collapsed, effectiveTab, jump]);

  // 手机地址栏和二次确认会改变可读高度，只有正在跟随的人需要继续看末行。
  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    listHeight.current = list.clientHeight;
    const resize = new ResizeObserver(() => {
      listHeight.current = list.clientHeight;
      if (following.current) list.scrollTop = list.scrollHeight;
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [collapsed]);

  useLayoutEffect(() => {
    // 同一批记录每次轮询都是新数组。只在末条真正变化时跟随，不抢先于滚动事件复位。
    const container = containerRef.current;
    if (container && following.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [tail?.id, tail?.text, shown.length, collapsed, effectiveTab]);

  return (
    <section className={`feed${collapsed ? ' feed--collapsed' : ''}`} aria-label="讨论内容">
      <div className="feed__head">
        <h2>讨论内容</h2>
        {collapsed || newCount === 0 ? null : (
          <button
            type="button"
            className="feed__new"
            onClick={() => {
              following.current = true;
              setReadThrough(null);
              const container = containerRef.current;
              if (container !== null) container.scrollTop = container.scrollHeight;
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
            if (!collapsed) savedTop.current = containerRef.current?.scrollTop ?? 0;
            setCollapsed((value) => !value);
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
              onClick={() => {
                manualTab.current = true;
                setTab('public');
              }}
            >
              公开发言
            </button>
            {wolfLines.length > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'wolf'}
                className={`feed__tab${effectiveTab === 'wolf' ? ' feed__tab--active' : ''}`}
                onClick={() => {
                  manualTab.current = true;
                  setTab('wolf');
                }}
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
            onScroll={(event) => {
              const container = event.currentTarget;
              // 确认区收起时浏览器可能先发出裁切导致的 scroll，下一帧才报告新高度。
              if (
                following.current &&
                listHeight.current !== null &&
                listHeight.current !== container.clientHeight
              )
                return;
              const bottom =
                container.scrollHeight - container.scrollTop - container.clientHeight < 2;
              following.current = bottom;
              setReadThrough((count) => (bottom ? null : (count ?? shown.length)));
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
        </>
      )}
    </section>
  );
}
