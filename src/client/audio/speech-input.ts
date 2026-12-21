/**
 * 玩家语音输入引擎适配层（RFC-028 §2.1 / AC-5 / AC-6）。
 *
 * - 定义与底层实现解耦的 `SpeechInputEngine` 接口，便于后续按需替换为云端 ASR 而无需改动 UI；
 * - 默认提供 `browserSpeechEngine`，基于浏览器原生 Web Speech API（`SpeechRecognition` / `webkitSpeechRecognition`），
 *   零外部依赖、零服务端音频上传，全部原始英文错误码映射为通俗中文提示。
 */

export type SpeechInputErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'no-speech'
  | 'audio-capture'
  | 'network'
  | 'aborted'
  | 'start-failed'
  | 'unknown';

export interface SpeechInputSession {
  stop(): void;
  abort(): void;
}

export interface SpeechInputCallbacks {
  onInterim(text: string): void;
  onFinal(text: string): void;
  onError(code: SpeechInputErrorCode, message: string): void;
  onEnd(): void;
}

export interface SpeechInputEngine {
  readonly id: string;
  isSupported(): boolean;
  start(options: { lang?: string }, callbacks: SpeechInputCallbacks): SpeechInputSession;
}

interface RecognitionAlternativeLike {
  transcript?: string;
}

interface RecognitionResultLike {
  isFinal?: boolean;
  0?: RecognitionAlternativeLike;
}

interface RecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<RecognitionResultLike>;
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort?: () => void;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionScope {
  SpeechRecognition?: new () => RecognitionLike;
  webkitSpeechRecognition?: new () => RecognitionLike;
}

export const UNSUPPORTED_VOICE_MESSAGE = '当前浏览器不支持语音输入，你可以直接打字输入。';

const NOOP_SESSION: SpeechInputSession = {
  stop: () => undefined,
  abort: () => undefined,
};

/** 将浏览器原生语音识别错误码翻译为玩家可读的中文提示（绝不裸露英文错误码）。 */
export function mapRecognitionError(rawError: string | undefined): {
  code: SpeechInputErrorCode;
  message: string;
} {
  switch (rawError) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        code: 'permission-denied',
        message: '麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问，或直接打字输入。',
      };
    case 'no-speech':
      return {
        code: 'no-speech',
        message: '没有听到说话声，请靠近麦克风重试，或直接打字输入。',
      };
    case 'audio-capture':
      return {
        code: 'audio-capture',
        message: '未检测到可用麦克风，请检查设备连接，或直接打字输入。',
      };
    case 'network':
      return {
        code: 'network',
        message: '浏览器语音识别服务暂时无法连接，请检查网络或直接打字输入。',
      };
    case 'aborted':
      return {
        code: 'aborted',
        message: '',
      };
    default:
      return {
        code: 'unknown',
        message: '语音识别暂时不可用，已保留现有草稿，你可以继续打字输入。',
      };
  }
}

function resolveRecognitionCtor(
  scope?: SpeechRecognitionScope,
): (new () => RecognitionLike) | undefined {
  const target =
    scope ??
    (typeof window === 'undefined' ? undefined : (window as unknown as SpeechRecognitionScope));
  if (target === undefined) return undefined;
  return target.SpeechRecognition ?? target.webkitSpeechRecognition;
}

/** 创建基于浏览器 Web Speech API 的默认语音识别引擎适配器。 */
export function browserSpeechEngine(scope?: SpeechRecognitionScope): SpeechInputEngine {
  return {
    id: 'browser-web-speech',
    isSupported() {
      return resolveRecognitionCtor(scope) !== undefined;
    },
    start(options, callbacks) {
      const Ctor = resolveRecognitionCtor(scope);
      if (Ctor === undefined) {
        callbacks.onError('unsupported', UNSUPPORTED_VOICE_MESSAGE);
        callbacks.onEnd();
        return NOOP_SESSION;
      }

      let ended = false;
      const finishOnce = () => {
        if (ended) return;
        ended = true;
        callbacks.onEnd();
      };

      let instance: RecognitionLike;
      try {
        instance = new Ctor();
      } catch {
        callbacks.onError('start-failed', '无法启动麦克风录音，请检查浏览器权限或直接打字输入。');
        finishOnce();
        return NOOP_SESSION;
      }

      instance.lang = options.lang ?? 'zh-CN';
      instance.interimResults = true;
      instance.continuous = false;

      instance.onresult = (event) => {
        if (ended) return;
        const results = event.results;
        const startIndex =
          typeof event.resultIndex === 'number' && event.resultIndex >= 0 ? event.resultIndex : 0;
        let interim = '';
        let finalText = '';
        for (let i = startIndex; i < results.length; i += 1) {
          const item = results[i];
          const text = item?.[0]?.transcript ?? '';
          if (text === '') continue;
          if (item?.isFinal === false) {
            interim += text;
          } else {
            finalText += text;
          }
        }
        if (finalText.trim() !== '') {
          callbacks.onFinal(finalText);
        }
        callbacks.onInterim(interim);
      };

      instance.onerror = (event) => {
        if (ended) return;
        const mapped = mapRecognitionError(event.error);
        callbacks.onInterim('');
        callbacks.onError(mapped.code, mapped.message);
        finishOnce();
      };

      instance.onend = () => {
        if (ended) return;
        callbacks.onInterim('');
        finishOnce();
      };

      try {
        instance.start();
      } catch {
        callbacks.onInterim('');
        callbacks.onError('start-failed', '无法启动麦克风录音，请检查浏览器权限或直接打字输入。');
        finishOnce();
        return NOOP_SESSION;
      }

      return {
        stop() {
          if (ended) return;
          try {
            instance.stop();
          } catch {
            // 底层异常时立即收尾，避免状态卡死
            finishOnce();
          }
        },
        abort() {
          if (ended) return;
          ended = true;
          try {
            if (typeof instance.abort === 'function') instance.abort();
            else instance.stop();
          } catch {
            // 忽略卸载清理时的底层异常
          }
          callbacks.onInterim('');
          callbacks.onEnd();
        },
      };
    },
  };
}
