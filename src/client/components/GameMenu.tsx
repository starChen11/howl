import { useEffect, useState, type ReactNode } from 'react';

import type { Role } from '@shared/domain';

import { OnboardingHints } from './OnboardingHints';

/** ESC 菜单：帮助与设置从主界面收进来，避免底部操作区越来越挤。 */
export function GameMenu({
  open,
  onClose,
  role,
  phaseHint,
  voiceOn,
  onVoiceChange,
  autoAdvance,
  onAutoAdvanceChange,
  seatsPanel,
  eventsPanel,
  notesPanel,
}: {
  open: boolean;
  onClose: () => void;
  role: Role;
  phaseHint: string;
  voiceOn: boolean;
  onVoiceChange: (enabled: boolean) => void;
  autoAdvance: boolean;
  onAutoAdvanceChange: (enabled: boolean) => void;
  seatsPanel?: ReactNode;
  eventsPanel?: ReactNode;
  notesPanel?: ReactNode;
}) {
  const [tab, setTab] = useState<'help' | 'seats' | 'events' | 'notes' | 'settings'>('help');

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="menu__backdrop" role="presentation" onClick={onClose}>
      <section
        className="menu"
        role="dialog"
        aria-modal="true"
        aria-label="游戏菜单"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="menu__header">
          <h2>菜单</h2>
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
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
            <OnboardingHints role={role} goal="先听一两轮，再决定信谁。" />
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
            <p className="menu__hint">关闭后 AI 发言、狼队讨论和赛后拷问都不再播放语音。</p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
