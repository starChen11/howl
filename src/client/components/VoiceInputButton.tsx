import { useCallback, useLayoutEffect, useRef } from 'react';

import { UNSUPPORTED_VOICE_MESSAGE } from '../audio/speech-input';
import { restoreBoardFocus } from '../board-focus';

/**
 * 统一玩家语音输入按钮与状态反馈（RFC-028 §2.2 / AC-1 / AC-2 / AC-7 / A11Y-1~4）。
 *
 * - 使用原生 `<button type="button">`、`aria-pressed` 与明确中文文字状态；
 * - 实时预览胶囊与错误提示拆为独立轻量组件，便于在主发言区、狼队夜聊与赛后拷问中灵活排版。
 */
export function VoiceInputButton({
  supported,
  listening,
  disabled = false,
  compact = false,
  onToggle,
}: {
  supported: boolean;
  listening: boolean;
  disabled?: boolean;
  compact?: boolean;
  onToggle: () => void;
}) {
  const unavailable = !supported;
  return (
    <button
      type="button"
      className={`button${compact ? ' button--compact' : ''}${listening ? ' button--recording' : ''}`}
      disabled={unavailable || disabled}
      data-voice-input=""
      aria-pressed={listening}
      title={
        unavailable ? UNSUPPORTED_VOICE_MESSAGE : listening ? '点击停止录音' : '用麦克风语音输入'
      }
      onClick={onToggle}
    >
      {listening ? '停止录音' : '语音输入'}
    </button>
  );
}

/** 语音识别实时临时预览胶囊（role="status"）与中文错误提示（role="alert"）。 */
export function VoiceInputFeedback({
  interimText,
  error,
}: {
  interimText: string;
  error: string | null;
}) {
  const preview = useRef<HTMLParagraphElement>(null);
  const follow = useRef(true);
  const lastEnd = useRef(0);
  const alignEnd = useCallback((box: HTMLParagraphElement) => {
    lastEnd.current = box.scrollHeight - box.clientHeight;
    if (follow.current) box.scrollTop = lastEnd.current;
  }, []);

  // 结束或报错时只接回仍在读临时文字的键盘焦点。新回合不自动选中操作。
  const attach = useCallback(
    (box: HTMLParagraphElement | null) => {
      preview.current = box;
      if (!box) return;
      // 横竖屏换行会改变末行位置。只跟随原本在看最新文字的人。
      const resize =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => alignEnd(box));
      resize?.observe(box);
      return () => {
        resize?.disconnect();
        preview.current = null;
        if (document.activeElement !== box) return;
        const footer = box.closest('.app__footer');
        if (!footer) return;
        const toggle = footer.querySelector('[data-voice-input]');
        queueMicrotask(() => {
          if (document.activeElement === document.body) restoreBoardFocus(toggle, 'menu');
        });
      };
    },
    [alignEnd],
  );

  useLayoutEffect(() => {
    const box = preview.current;
    if (!box) follow.current = true;
    else alignEnd(box);
  }, [interimText, alignEnd]);
  return (
    <>
      {interimText === '' ? null : (
        <p
          className="voice-input__preview"
          role="status"
          aria-live="polite"
          ref={attach}
          tabIndex={0}
          onScroll={({ currentTarget: box }) => {
            // WebKit 的 End 滚动通知可能落在换行后、尺寸通知前。
            const end = Math.min(lastEnd.current, box.scrollHeight - box.clientHeight);
            follow.current = end - box.scrollTop < 2;
          }}
        >
          正在识别：{interimText}
        </p>
      )}
      {error === null ? null : (
        <p className="input__error voice-input__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
