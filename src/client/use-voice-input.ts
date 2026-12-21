import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  UNSUPPORTED_VOICE_MESSAGE,
  browserSpeechEngine,
  type SpeechInputEngine,
  type SpeechInputSession,
} from './audio/speech-input';

export interface VoiceInputState {
  supported: boolean;
  listening: boolean;
  interimText: string;
  error: string | null;
  toggle: () => void;
  /** 柔和停麦（用户点击「停止录音」），允许底层把尾句最终结果冲刷进草稿。 */
  stop: () => void;
  /** 立即中止（表单提交、跳过、切换阶段或卸载），丢弃尚未落定的尾句。 */
  abort: () => void;
  clearError: () => void;
}

/**
 * 统一玩家语音输入状态钩子（RFC-028 §2.2 / AC-1 ~ AC-6）。
 *
 * - 通过 `SpeechInputEngine` 适配器启动/停止识别，组件不直接耦合浏览器全局对象；
 * - 实时中间结果仅进入 `interimText` 预览，不污染草稿与自动提交；
 * - 最终识别片段通过 `onAppend` 追加到已有草稿之后，绝不自动提交；
 * - 组件卸载时自动中止会话，防止麦克风跨阶段泄漏。
 */
export function useVoiceInput({
  onAppend,
  engine,
  lang = 'zh-CN',
}: {
  onAppend: (segment: string) => void;
  engine?: SpeechInputEngine;
  lang?: string;
}): VoiceInputState {
  const activeEngine = useMemo(() => engine ?? browserSpeechEngine(), [engine]);
  const supported = activeEngine.isSupported();
  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onAppendRef = useRef(onAppend);
  onAppendRef.current = onAppend;
  const sessionRef = useRef<SpeechInputSession | null>(null);
  const sessionTokenRef = useRef(0);

  const stop = useCallback(() => {
    // 保留 sessionRef.current 直到 onEnd/abort/重开，确保 stop() 后、onend 前触发 abort() 或重开仍能中止底层会话
    sessionRef.current?.stop();
    setListening(false);
    setInterimText('');
  }, []);

  const abort = useCallback(() => {
    sessionTokenRef.current += 1;
    const current = sessionRef.current;
    sessionRef.current = null;
    current?.abort();
    setListening(false);
    setInterimText('');
  }, []);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      const current = sessionRef.current;
      sessionRef.current = null;
      current?.abort();
    };
  }, []);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    if (!activeEngine.isSupported()) {
      setError(UNSUPPORTED_VOICE_MESSAGE);
      return;
    }

    // 若上一次 stop() 尚未收到 onend，先中止旧会话再开启新会话
    const previous = sessionRef.current;
    sessionRef.current = null;
    sessionTokenRef.current += 1;
    previous?.abort();

    const token = sessionTokenRef.current + 1;
    sessionTokenRef.current = token;
    setError(null);
    setInterimText('');
    setListening(true);

    const session = activeEngine.start(
      { lang },
      {
        onInterim(text) {
          if (sessionTokenRef.current !== token) return;
          setInterimText(text);
        },
        onFinal(text) {
          if (sessionTokenRef.current !== token) return;
          setInterimText('');
          if (text.trim() !== '') onAppendRef.current(text);
        },
        onError(code, message) {
          if (sessionTokenRef.current !== token) return;
          setInterimText('');
          if (code === 'aborted') {
            setError(null);
          } else {
            setError(message);
          }
          setListening(false);
          sessionRef.current = null;
        },
        onEnd() {
          if (sessionTokenRef.current !== token) return;
          setListening(false);
          setInterimText('');
          sessionRef.current = null;
        },
      },
    );

    if (sessionTokenRef.current === token) {
      sessionRef.current = session;
    }
  }, [activeEngine, lang, listening, stop]);

  return { supported, listening, interimText, error, toggle, stop, abort, clearError };
}
