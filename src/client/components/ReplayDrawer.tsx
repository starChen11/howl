import { useEffect, useRef, type ReactNode } from 'react';

import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot, ThoughtEntry } from '@shared/replay';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { formatPerspectiveEvent, whenLabel } from '../replay-helpers';
import { CharacterAvatar } from './CharacterAvatar';
import { PerspectiveFilter } from './PerspectiveFilter';
import { ThoughtCard } from './ThoughtCard';

/**
 * 复盘无障碍模态抽屉（RFC-034 §2.2 / AC-5 / A11Y-1 / A11Y-2）。
 *
 * - `role="dialog" aria-modal="true"`；
 * - 打开时初始聚焦抽屉、Tab / Shift+Tab 焦点陷阱不逃逸、`Escape` 关闭并把焦点归还触发按钮。
 */
export function ReplayDrawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      const previous = restoreFocus.current;
      restoreFocus.current = null;
      if (previous !== null && previous.isConnected) previous.focus();
      return;
    }
    const active = document.activeElement;
    restoreFocus.current = active instanceof HTMLElement ? active : null;
    dialogRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (dialog === null) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      const leavingForward = current === last || current === dialog || !dialog.contains(current);
      const leavingBackward = current === first || current === dialog || !dialog.contains(current);
      if (event.shiftKey ? leavingBackward : leavingForward) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!open) return null;

  return (
    <div className="replay__drawer-backdrop" onClick={onClose} role="presentation">
      <section
        className="replay__drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="replay__drawer-head">
          <h2>{title}</h2>
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="replay__drawer-body">{children}</div>
      </section>
    </div>
  );
}

/** 复盘抽屉内容渲染（身份 / 视角 / 推理三合一，供 ReplayPage 拆分控行）。 */
export function ReplayDrawerContent({
  panel,
  snapshot,
  characters,
  selected,
  perspective,
  thoughts,
  onSelectSeat,
  onJumpThought,
}: {
  panel: 'seats' | 'perspective' | 'thoughts' | null;
  snapshot: ReplaySnapshot;
  characters: CharacterAssignment;
  selected: number | null;
  perspective: { seat: number; seq: number; view: ProjectedContext } | null;
  thoughts: readonly ThoughtEntry[];
  onSelectSeat: (seat: number | null) => void;
  onJumpThought: (seq: number) => void;
}) {
  if (panel === 'seats') {
    return (
      <ul className="replay__drawer-seats">
        {snapshot.seats.map((seat) => {
          const profile = characterForSeat(characters, seat.seat);
          return (
            <li key={seat.seat} className="replay__drawer-seat-row">
              <CharacterAvatar seat={seat.seat} character={profile} size="xs" dead={!seat.alive} />
              <span>
                {seat.seat} 号：{seat.roleLabel}
                {seat.personaLabel === null ? '' : `（${seat.personaLabel}）`}
                {seat.alive ? '' : '（已出局）'}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }
  if (panel === 'perspective') {
    return (
      <>
        <PerspectiveFilter
          seats={snapshot.seats}
          selected={selected}
          characters={characters}
          onSelect={onSelectSeat}
        />
        {perspective === null ? null : (
          <section aria-label="抽屉席位视角">
            <h3>
              {perspective.seat} 号在节点 #{perspective.seq} 当时知道什么
            </h3>
            <ul>
              {perspective.view.publicEvents.map((event) => (
                <li key={`pub-${event.seq}`}>公开：{formatPerspectiveEvent(event)}</li>
              ))}
              {perspective.view.privateEvents.map((event) => (
                <li key={`priv-${event.seq}`}>私有：{formatPerspectiveEvent(event)}</li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }
  if (panel === 'thoughts') {
    return (
      <section aria-label="推理">
        {thoughts.length === 0 ? <p>这一局没有记录到推理。</p> : null}
        {thoughts.map((thought) => (
          <button
            key={`${thought.seq}-${thought.seat}`}
            type="button"
            className="thought__jump"
            onClick={() => onJumpThought(thought.seq)}
          >
            <ThoughtCard thought={thought} when={whenLabel(thought.seq, snapshot.timeline)} />
          </button>
        ))}
      </section>
    );
  }
  return null;
}
