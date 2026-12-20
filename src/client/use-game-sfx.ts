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
  gameId,
  theme,
  display,
  voiceOn,
}: {
  gameId?: string;
  theme: 'day' | 'night';
  display: ProjectedContext | null;
  voiceOn: boolean;
}) {
  const [sfxOn, setSfxOnState] = useState<boolean>(() => readSfxEnabled());
  const prevTheme = useRef<'day' | 'night' | null>(null);
  const prevPhase = useRef<string | null>(null);
  const lastShotSeq = useRef<number>(0);

  // 切换新对局时复位内部状态引用，避免沿用上一局 seq / theme
  useEffect(() => {
    prevTheme.current = null;
    prevPhase.current = null;
    lastShotSeq.current = 0;
  }, [gameId]);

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
      const payload = latestShot.payload as { target?: number | null } | undefined;
      // 仅实际开枪命中具体席位时响枪；放弃开枪（target: null）不播枪声
      if (lastShotSeq.current !== 0 && typeof payload?.target === 'number') {
        trigger('hunterShot');
      }
      lastShotSeq.current = latestShot.seq;
    } else if (lastShotSeq.current === 0 && display.publicEvents.length > 0) {
      lastShotSeq.current = display.publicEvents[display.publicEvents.length - 1]?.seq ?? 0;
    }
  }, [display, trigger]);

  return { sfxOn, setSfxOn, triggerSfx: trigger };
}

/** 判定提交动作是否应触发投票/确认落子微音效（发言与狼队聊天不触发）。 */
export function shouldPlayActionTap(action: Record<string, unknown>): boolean {
  return action['type'] !== 'SPEECH' && action['type'] !== 'WOLF_CHAT';
}
