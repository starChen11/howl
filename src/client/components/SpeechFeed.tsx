import { useEffect, useRef, useState } from 'react';

/**
 * 发言流（RFC-012 §2.1 / §4；RFC-022 §7 的竞选发言列表）。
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
}

export function SpeechFeed({
  lines,
  wolfLines = [],
  highlightSeq,
}: {
  lines: SpeechLine[];
  /** 当前玩家可见的狼队讨论；只有狼会传，非狼为空。 */
  wolfLines?: SpeechLine[];
  highlightSeq?: number | null;
}) {
  const [tab, setTab] = useState<'public' | 'wolf'>('public');

  useEffect(() => {
    // 夜间狼队开始聊天时，公开区通常是空的；自动切到狼队讨论，
    // 但不覆盖玩家已经手动选择的标签。
    if (wolfLines.length > 0 && lines.length === 0 && tab === 'public') setTab('wolf');
  }, [wolfLines.length, lines.length, tab]);

  const shown = tab === 'wolf' ? wolfLines : lines;
  const endRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 40;
    if (!atBottom) return;
    // jsdom（测试环境）没有实现 scrollIntoView；浏览器里才有。
    const target = endRef.current as
      (HTMLElement & { scrollIntoView?: (options?: unknown) => void }) | null;
    target?.scrollIntoView?.({ block: 'end' });
  }, [shown.length]);

  return (
    <section className="feed" aria-label="讨论内容">
      <h2>讨论内容</h2>
      <div className="feed__tabs" role="tablist" aria-label="讨论类型">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'public'}
          className={`feed__tab${tab === 'public' ? ' feed__tab--active' : ''}`}
          onClick={() => setTab('public')}
        >
          公开发言
        </button>
        {wolfLines.length > 0 ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'wolf'}
            className={`feed__tab${tab === 'wolf' ? ' feed__tab--active' : ''}`}
            onClick={() => setTab('wolf')}
          >
            狼队讨论 <span className="feed__tag feed__tag--wolf">仅狼可见</span>
          </button>
        ) : null}
      </div>
      <ol className="feed__list" ref={containerRef} aria-live="polite">
        {shown.map((line) => (
          <li
            key={line.id}
            className={`feed__line${line.id === highlightSeq ? ' feed__line--highlight' : ''}`}
            data-seq={line.id}
          >
            {line.tag === undefined ? null : (
              <span className={`feed__tag${tab === 'wolf' ? ' feed__tag--wolf' : ''}`}>
                {line.tag}
              </span>
            )}
            {tab === 'wolf' ? null : <span className="feed__seat">{line.seat} 号</span>}
            <span className="feed__text">
              {tab === 'wolf' ? `${line.seat} 号：${line.text}` : line.text}
            </span>
            {line.degraded === true ? <span className="feed__degraded">（模型降级）</span> : null}
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="feed__empty">{tab === 'wolf' ? '狼队还没有讨论。' : '还没有人发言。'}</li>
        ) : null}
      </ol>
      <div ref={endRef} />
    </section>
  );
}
