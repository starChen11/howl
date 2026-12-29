import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { Role } from '@shared/domain';

import { MusicControl } from '../audio/MusicControl';
import { restoreBoardFocus } from '../board-focus';
import { OnboardingHints } from './OnboardingHints';

/** ESC 菜单：帮助与设置从主界面收进来，避免底部操作区越来越挤。 */
export function GameMenu({
  open,
  onClose,
  onExit,
  role,
  phaseHint,
  voiceOn,
  onVoiceChange,
  autoAdvance,
  onAutoAdvanceChange,
  sfxOn,
  onSfxChange,
  seatsPanel,
  eventsPanel,
  notesPanel,
}: {
  open: boolean;
  onClose: () => void;
  onExit?: () => void;
  role: Role;
  phaseHint: string;
  voiceOn: boolean;
  onVoiceChange: (enabled: boolean) => void;
  autoAdvance: boolean;
  onAutoAdvanceChange: (enabled: boolean) => void;
  sfxOn?: boolean;
  onSfxChange?: (enabled: boolean) => void;
  seatsPanel?: ReactNode;
  eventsPanel?: ReactNode;
  notesPanel?: ReactNode;
}) {
  const [tab, setTab] = useState<'help' | 'seats' | 'events' | 'notes' | 'settings'>('help');
  const dialogRef = useRef<HTMLElement>(null);
  const helpTab = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) {
      const previous = opener.current;
      opener.current = null;
      // 主动跳到原话时，记录已接管焦点。普通关闭才回到原来的按钮或输入框。
      if (previous && document.activeElement === document.body) restoreBoardFocus(previous, 'menu');
      return;
    }
    opener.current = document.activeElement ?? document.body;
    // 初始焦点落在对话框容器本身（tabIndex=-1）：读屏会先报出「游戏菜单」，
    // 下一次 Tab 再进入关闭按钮与 tab 列表。
    dialogRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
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
      const active = document.activeElement;
      const leavingForward = active === last || active === dialog || !dialog.contains(active);
      const leavingBackward = active === first || active === dialog || !dialog.contains(active);
      if (event.shiftKey ? leavingBackward : leavingForward) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="menu__backdrop" data-dialog-layer="menu" role="presentation" onClick={onClose}>
      <section
        className="menu"
        role="dialog"
        aria-modal="true"
        aria-label="游戏菜单"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="menu__header">
          <h2>菜单</h2>
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
          {onExit && (
            <button className="button menu__exit" type="button" onClick={onExit}>
              退出本局
            </button>
          )}
        </header>
        <div className="menu__tabs" role="tablist">
          {(
            [
              ['help', '帮助'],
              ...(seatsPanel === undefined ? [] : [['seats', '席位'] as const]),
              ...(eventsPanel === undefined ? [] : [['events', '公开事件'] as const]),
              ...(notesPanel === undefined ? [] : [['notes', '记事板'] as const]),
              ['settings', '设置'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              ref={id === 'help' ? helpTab : undefined}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`menu__tab${tab === id ? ' menu__tab--active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'help' ? (
          <div className="menu__body">
            <p>{phaseHint}</p>
            <OnboardingHints
              role={role}
              goal="先听一两轮，再决定信谁。"
              onDismiss={() => helpTab.current?.focus()}
            />
          </div>
        ) : null}
        {tab === 'seats' ? <div className="menu__body">{seatsPanel}</div> : null}
        {tab === 'events' ? <div className="menu__body">{eventsPanel}</div> : null}
        {tab === 'notes' ? <div className="menu__body">{notesPanel}</div> : null}
        {tab === 'settings' ? (
          <div className="menu__body">
            <label className="menu__setting">
              <input
                type="checkbox"
                checked={voiceOn}
                onChange={(event) => onVoiceChange(event.target.checked)}
              />
              语音播报
            </label>
            <label className="menu__setting">
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(event) => onAutoAdvanceChange(event.target.checked)}
              />
              语音播完后自动下一条
            </label>
            {onSfxChange === undefined ? null : (
              <label className="menu__setting">
                <input
                  type="checkbox"
                  checked={sfxOn === true}
                  onChange={(event) => onSfxChange(event.target.checked)}
                />
                界面音效
              </label>
            )}
            <MusicControl locked={!voiceOn} />
            <p className="menu__hint">
              角色用日语说话，字幕保留中文。关闭语音播报后，AI
              发言、狼队讨论、赛后拷问、界面音效和背景音乐将同步静音。
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
