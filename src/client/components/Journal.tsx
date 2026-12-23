import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { ProjectedContext } from '@shared/project';
import { restoreBoardFocus } from '../board-focus';
import { dateText } from '../event-date';
import { buildPanelEntries, type PanelEntry } from './EventPanel';
import { Notepad } from './Notepad';
import { MobileJournal } from './SpeechFeed';

const phoneLayout = '(max-width: 1023px)';
const pages = ['发言记录', '票型', '笔记'] as const;
type Page = (typeof pages)[number];
interface JournalProps {
  identityOpen?: boolean;
  gameId: string;
  display: ProjectedContext;
  panelEntries?: PanelEntry[] | undefined;
  stageSeq?: number | undefined;
  thinkingSeat?: number | null;
  streamError?: boolean;
  jump: { seq: number } | null;
  onJump: (seq: number) => void;
  onRead?: () => void;
  children: ReactNode;
}

export function Journal(props: JournalProps) {
  return <Book key={props.gameId} {...props} />;
}

/** 保持三页挂载，以便在查票、看原话与编辑笔记之间来回切换时保留位置与选区。 */
function Book({
  identityOpen = false,
  gameId,
  display,
  panelEntries,
  stageSeq,
  jump,
  onJump,
  onRead,
  children,
  thinkingSeat = null,
  streamError = false,
}: JournalProps) {
  const id = useId();
  const [page, setPage] = useState<Page>('发言记录');
  const [opened, setOpened] = useState(false);
  const [mobile, setMobile] = useState(() => window.matchMedia?.(phoneLayout).matches ?? false);
  const [previousJump, setPreviousJump] = useState(jump);
  const [source, setSource] = useState<HTMLButtonElement | null>(null);
  const [origin, setOrigin] = useState<{ button: HTMLButtonElement; stage: boolean } | null>(null);
  const show = !mobile || opened;
  const live =
    thinkingSeat === null
      ? streamError
        ? '正在自动同步最新发言'
        : ''
      : `${thinkingSeat} 号正在思考${streamError ? ' · 同步中' : '…'}`;
  const root = useRef<HTMLElement>(null);

  // 发言列表在布局阶段定位。滚动前就要让目标解除 inert。
  if (previousJump !== jump) {
    setPreviousJump(jump);
    const stage = jump !== null && stageSeq === jump.seq;
    setOrigin(source && jump ? { button: source, stage } : null);
    setSource(null);
    if (jump) {
      setOpened(!stage);
      setPage('发言记录');
    }
  }

  useLayoutEffect(() => {
    const media = window.matchMedia?.(phoneLayout);
    const update = () => setMobile(media?.matches ?? false);
    media?.addEventListener?.('change', update);
    return () => media?.removeEventListener?.('change', update);
  }, []);

  useLayoutEffect(() => {
    // 横屏时身份卡也可能挡住确认、弃权等按钮。两个浮层共用一次隔离，交接中不先解锁。
    if (!mobile || (!show && !identityOpen)) return;
    const board = root.current?.closest('.app__stage-col')?.querySelector('.playfield');
    if (!board || board.hasAttribute('inert')) return;
    board.setAttribute('inert', '');
    return () => board.removeAttribute('inert');
  }, [mobile, show, identityOpen]);

  const ballots = useMemo(() => {
    const votes = new Set(
      display.publicEvents
        .filter((e) => e.type === 'VOTE_REVEALED' || e.type === 'SHERIFF_VOTE_REVEALED')
        .map((e) => e.seq),
    );
    return (panelEntries ?? buildPanelEntries(display)).filter((entry) => votes.has(entry.seq));
  }, [display, panelEntries]);

  const select = (next: Page) => {
    setPage(next);
    setOrigin(null);
  };

  // 焦点只交接一次。等待身份收回和 inert 一并提交，再聚焦当前可见的控件。
  const focus = useRef<'tab' | 'board' | HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const pending = focus.current;
    if (!pending) return;
    focus.current = null;
    if (pending === 'board') {
      const field = root.current?.closest('.app__stage-col')?.querySelector('.playfield');
      if (!field) return;
      // 狼票与队友播报可以并行，优先回到当前可操作的输入框或已选座位。
      const target =
        field.querySelector('.settlement button:enabled') ??
        field.querySelector('.settlement') ??
        field.querySelector('.app__footer textarea:enabled, .app__footer input:enabled') ??
        field.querySelector('.app__footer .target-card[aria-pressed="true"]:enabled') ??
        field.querySelector('.app__footer button:enabled') ??
        field.querySelector('.galgame-stage__surface');
      restoreBoardFocus(target, 'action');
      return;
    }
    const button =
      pending === 'tab'
        ? root.current?.querySelector<HTMLButtonElement>('.journal__tabs [aria-selected="true"]')
        : pending;
    button?.focus({ preventScroll: true });
  }, [show, page]);

  const back = () => {
    focus.current = origin?.button ?? 'tab';
    onRead?.();
    select('票型');
    setOpened(true);
  };
  const close = () => {
    focus.current = 'board';
    setOpened(false);
  };
  const open = () => {
    focus.current = 'tab';
    onRead?.();
    setOpened(true);
  };

  return (
    <aside className={`journal${show ? ' journal--open' : ''}`} ref={root} aria-label="手账">
      {!show ? (
        <button
          type="button"
          className="journal__open feed__toggle"
          aria-expanded={false}
          aria-controls={id}
          aria-describedby={live ? id + '-live' : undefined}
          aria-label={origin?.stage ? '返回票型' : '展开记录'}
          onClick={origin?.stage ? back : open}
        >
          <svg
            aria-hidden="true"
            width="26"
            height="22"
            viewBox="0 0 26 22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M1 3Q7 1 13 5Q19 1 25 3V19Q19 17 13 21Q7 17 1 19Z M13 5V21" />
          </svg>
          {origin?.stage ? '返回票型' : '记录'}
          {live ? (
            <span
              id={id + '-live'}
              className={`journal__live feed__thinking${streamError ? ' feed__thinking--error' : ''}`}
              role="status"
            >
              {live}
            </span>
          ) : null}
        </button>
      ) : null}
      <div
        className="journal__sheet"
        aria-hidden={!show}
        inert={!show}
        id={id}
        onKeyDown={(event) => {
          if (
            // 换屏后首个按键可能先于媒体查询的 change 事件到达。
            !window.matchMedia?.(phoneLayout).matches ||
            !show ||
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) close();
        }}
      >
        <div className="journal__tabs" role="tablist" aria-label="手账页">
          {pages.map((label, index) => (
            <button
              key={label}
              type="button"
              role="tab"
              tabIndex={page === label ? 0 : -1}
              aria-selected={page === label}
              id={id + '-t' + index}
              aria-controls={id + '-p' + index}
              onClick={() => select(label)}
              onKeyDown={(event) => {
                const keys: Record<string, number> = {
                  ArrowLeft: (index + pages.length - 1) % pages.length,
                  ArrowRight: (index + 1) % pages.length,
                  Home: 0,
                  End: pages.length - 1,
                };
                const next = pages[keys[event.key] ?? -1];
                if (
                  !next ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.nativeEvent.isComposing
                )
                  return;
                event.preventDefault();
                select(next);
                document
                  .getElementById(id + '-t' + pages.indexOf(next))
                  ?.focus({ preventScroll: true });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {mobile && show ? (
          <button
            type="button"
            className="journal__close feed__toggle"
            aria-label="收起记录"
            aria-expanded={true}
            aria-controls={id}
            onClick={close}
          >
            收起
          </button>
        ) : null}
        {origin ? (
          <button type="button" className="journal__back" onClick={back}>
            返回票型
          </button>
        ) : null}
        <div className="journal__pages">
          <div
            role="tabpanel"
            id={id + '-p0'}
            aria-labelledby={id + '-t0'}
            aria-hidden={page !== '发言记录'}
            inert={page !== '发言记录'}
          >
            <MobileJournal.Provider value={mobile ? (show ? 'open' : 'closed') : null}>
              {children}
            </MobileJournal.Provider>
          </div>
          <div
            role="tabpanel"
            id={id + '-p1'}
            aria-labelledby={id + '-t1'}
            aria-hidden={page !== '票型'}
            inert={page !== '票型'}
          >
            <ol className="journal__votes" tabIndex={0} aria-label="公开票型">
              {ballots.map((entry) => (
                <li key={entry.seq}>
                  <strong>
                    {dateText(entry)} · {entry.kind === 'vote' ? '放逐投票' : '警长投票'}
                  </strong>
                  <p>{entry.text}</p>
                  <button
                    type="button"
                    disabled={entry.anchor === null}
                    onClick={(e) => {
                      if (entry.anchor === null) return;
                      setSource(e.currentTarget);
                      onJump(entry.anchor);
                    }}
                  >
                    {entry.anchor === null ? '没有更早的公开发言' : '查看原话'}
                  </button>
                </li>
              ))}
              {!ballots.length ? <li>还没有公开的票型。</li> : null}
            </ol>
          </div>
          <div
            role="tabpanel"
            id={id + '-p2'}
            aria-labelledby={id + '-t2'}
            aria-hidden={page !== '笔记'}
            inert={page !== '笔记'}
          >
            <Notepad gameId={gameId} journal />
          </div>
        </div>
      </div>
    </aside>
  );
}
