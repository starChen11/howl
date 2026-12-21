import { useState } from 'react';

import { SPEECH_MAX_CHARS, charCount } from '@shared/speech';

import type { SpeechInputEngine } from '../audio/speech-input';
import { useVoiceInput } from '../use-voice-input';
import { VoiceInputButton, VoiceInputFeedback } from './VoiceInputButton';

/**
 * 玩家输入区（RFC-011 §2.2 / RFC-012 §2.2 / RFC-022 §7 / RFC-028）。
 *
 * - 300 字上限按 Unicode 算（与后端同一函数）；
 * - 引导提示**不代填**；
 * - 倒计时只是显示，服务端才是权威；
 * - 竞选发言、PK 发言、警长归票发言与遗言复用同一个输入框，共享统一语音输入能力（F61）。
 */
export function SpeechInput({
  remaining,
  onSubmit,
  onSkip,
  onDraft,
  heading = '你的发言',
  hint = '可以说说：你怀疑谁、为什么；你相信谁、为什么。',
  submitLabel = '发言',
  skipLabel = '过',
  voiceEngine,
}: {
  remaining: number;
  onSubmit: (text: string) => void;
  onSkip: () => void;
  /** 草稿同步（节流由调用方负责）。 */
  onDraft?: (text: string) => void;
  /** 输入区标题。竞选 / PK / 归票 / 遗言会传入不同的标题。 */
  heading?: string;
  /** 输入区提示。 */
  hint?: string;
  submitLabel?: string;
  skipLabel?: string;
  /** 可选识别引擎（默认浏览器 Web Speech API；测试或未来云端 ASR 可注入）。 */
  voiceEngine?: SpeechInputEngine;
}) {
  const [text, setText] = useState('');
  const voice = useVoiceInput({
    ...(voiceEngine === undefined ? {} : { engine: voiceEngine }),
    onAppend(segment) {
      setText((previous) => {
        const next = `${previous}${segment}`;
        onDraft?.(next);
        return next;
      });
    },
  });

  const count = charCount(text);
  const over = count > SPEECH_MAX_CHARS;

  const submitDraft = () => {
    if (over) return;
    voice.abort();
    const trimmed = text.trim();
    if (trimmed.length === 0) onSkip();
    else onSubmit(text);
  };

  return (
    <form
      className="input"
      aria-label="发言区"
      onKeyDown={(event) => {
        // Tab 或鼠标移焦后，浏览器会把仍按住的键当成按钮点击。保留首次按键和原位编辑。
        if (
          event.target instanceof HTMLButtonElement &&
          (event.key === 'Enter' || event.key === ' ') &&
          (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
        )
          event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submitDraft();
      }}
    >
      <div className="input__head">
        <label className="input__label" htmlFor="speech">
          {heading}
        </label>
        <p className="input__meta">
          {count}/{SPEECH_MAX_CHARS} 字 · {remaining} 秒
        </p>
      </div>
      <p className="input__hint" id="speech-hint">
        {hint}
      </p>
      <textarea
        id="speech"
        className="input__box"
        aria-describedby="speech-hint"
        value={text}
        maxLength={SPEECH_MAX_CHARS + 50}
        onChange={(event) => {
          setText(event.target.value);
          onDraft?.(event.target.value);
        }}
        onKeyDown={(event) => {
          // 选字和换行留给编辑器。先松 Shift 时，仍按住的 Enter 不能变成提交。
          if (event.key !== 'Enter' || event.shiftKey) return;
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) submitDraft();
        }}
      />
      <div className="input__actions">
        <button type="submit" className="button button--primary" disabled={over}>
          {submitLabel}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            voice.abort();
            onSkip();
          }}
        >
          {skipLabel}
        </button>
        <VoiceInputButton
          supported={voice.supported}
          listening={voice.listening}
          onToggle={voice.toggle}
        />
      </div>
      <VoiceInputFeedback interimText={voice.interimText} error={voice.error} />
      {over ? (
        <p className="input__error" role="alert">
          超过 {SPEECH_MAX_CHARS} 字，请删减后再发。
        </p>
      ) : null}
    </form>
  );
}
