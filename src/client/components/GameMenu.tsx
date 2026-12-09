import { useEffect, useState } from 'react';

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
}: {
  open: boolean;
  onClose: () => void;
  role: Role;
  phaseHint: string;
  voiceOn: boolean;
  onVoiceChange: (enabled: boolean) => void;
}) {
  const [tab, setTab] = useState<'help' | 'settings'>('help');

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
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'help'}
            className={`menu__tab${tab === 'help' ? ' menu__tab--active' : ''}`}
            onClick={() => setTab('help')}
          >
            帮助
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'settings'}
            className={`menu__tab${tab === 'settings' ? ' menu__tab--active' : ''}`}
            onClick={() => setTab('settings')}
          >
            设置
          </button>
        </div>
        {tab === 'help' ? (
          <div className="menu__body">
            <p>{phaseHint}</p>
            <OnboardingHints role={role} goal="先听一两轮，再决定信谁。" />
          </div>
        ) : (
          <div className="menu__body">
            <label className="menu__setting">
              <input
                type="checkbox"
                checked={voiceOn}
                onChange={(event) => onVoiceChange(event.target.checked)}
              />
              语音播报
            </label>
            <p className="menu__hint">关闭后 AI 发言、狼队讨论和赛后拷问都不再播放语音。</p>
          </div>
        )}
      </section>
    </div>
  );
}
