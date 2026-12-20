import { useCallback, useEffect, useRef, useState } from 'react';

import type { ProjectedContext } from '@shared/project';

import { playSfx, readSfxEnabled, writeSfxEnabled, type SfxKind } from './audio/sfx';

/**
 * 对局轻音效状态与公开阶段触发钩子（RFC-034 §2.4 / AC-8）。
 *
 * - 只依据公开主题切换与公开事件触发，不碰 VoiceGate / TurnGate；
 * - 静音（voiceOn === false）或关闭「界面音效」时静默不发声。
 */
export function useGameSfx({
  theme,
  display,
  voiceOn,
}: {
  theme: 'day' | 'night';
  display: ProjectedContext | null;
  voiceOn: boolean;
}) {
  const [sfxOn, setSfxOnState] = useState<boolean>(() => readSfxEnabled());
  const prevTheme = useRef<'day' | 'night' | null>(null);
  const prevPhase = useRef<string | null>(null);
  const lastShotSeq = useRef<number>(0);

  const setSfxOn = useCallback((enabled: boolean) => {
    setSfxOnState(enabled);
    writeSfxEnabled(enabled);
  }, []);

  const trigger = useCallback(
    (kind: SfxKind) => {
      playSfx(kind, { enabled: sfxOn, muted: !voiceOn });
    },
    [sfxOn, voiceOn],
  );

  // 昼夜切换触发入夜风铃 / 天亮清钟（首次挂载不误响）
  useEffect(() => {
    if (display === null) return;
    if (prevTheme.current !== null && prevTheme.current !== theme) {
      trigger(theme === 'night' ? 'nightChime' : 'dayBell');
    }
    prevTheme.current = theme;
  }, [display, theme, trigger]);

  // 终局切入翻牌轻响 + 公开开枪事件轻效
  useEffect(() => {
    if (display === null) return;
    if (
      prevPhase.current !== null &&
      prevPhase.current !== 'FINISHED' &&
      display.phase === 'FINISHED'
    ) {
      trigger('cardFlip');
    }
    prevPhase.current = display.phase;

    const latestShot = [...display.publicEvents]
      .reverse()
      .find((event) => event.type === 'HUNTER_SHOOT');
    if (latestShot !== undefined && latestShot.seq > lastShotSeq.current) {
      if (lastShotSeq.current !== 0) trigger('hunterShot');
      lastShotSeq.current = latestShot.seq;
    } else if (lastShotSeq.current === 0 && display.publicEvents.length > 0) {
      lastShotSeq.current = display.publicEvents[display.publicEvents.length - 1]?.seq ?? 0;
    }
  }, [display, trigger]);

  return { sfxOn, setSfxOn, triggerSfx: trigger };
}
