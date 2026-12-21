import { UNSUPPORTED_VOICE_MESSAGE } from '../audio/speech-input';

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
  return (
    <>
      {interimText === '' ? null : (
        <p className="voice-input__preview" role="status" aria-live="polite">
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
