/**
 * CosyVoice 3 sidecar 的 HTTP 客户端（RFC-027）。
 *
 * 只由服务端调用；模型地址与超时都是服务端配置，不进 client build。
 */
export interface TtsRequest {
  text: string;
  voiceId: string;
  instruction: string;
}

export type TtsResult =
  | { ok: true; audio: Uint8Array; contentType: string }
  | { ok: false; code: 'TTS_UNAVAILABLE' | 'TTS_TIMEOUT' | 'TTS_ERROR'; message: string };

const DEFAULT_TTS_URL = 'http://127.0.0.1:8765';
const TTS_CACHE_LIMIT = 64;

export interface VoiceTtsCache {
  get(key: string): { audio: Uint8Array; contentType: string } | undefined;
  set(key: string, value: { audio: Uint8Array; contentType: string }): void;
}

/** RFC-027 结果缓存。显式注入，作用域随 app 实例；不是隐藏的模块级存储（AC-12）。 */
export function createVoiceTtsCache(): VoiceTtsCache {
  const entries: Record<string, { audio: Uint8Array; contentType: string }> = Object.create(null);
  return {
    get: (key) => entries[key],
    set(key, value) {
      entries[key] = value;
      const keys = Object.keys(entries);
      if (keys.length > TTS_CACHE_LIMIT) delete entries[keys[0] as string];
    },
  };
}

export function isVoiceTtsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.HOWL_TTS_ENABLED ?? '').trim().toLowerCase();
  if (['0', 'false', 'off'].includes(flag)) return false;
  if (['1', 'true', 'on'].includes(flag)) return true;
  return (env.HOWL_TTS_URL ?? '').trim() !== '';
}

export async function synthesizeVoice(
  request: TtsRequest,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    cache?: VoiceTtsCache;
  } = {},
): Promise<TtsResult> {
  const env = options.env ?? process.env;
  if (!isVoiceTtsConfigured(env)) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置语音引擎' };
  }
  const base = (env.HOWL_TTS_URL ?? '').trim().replace(/\/$/, '') || DEFAULT_TTS_URL;
  const cacheKey = `${base}\n${request.voiceId}\n${request.instruction}\n${request.text}`;
  const cached = options.cache?.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, audio: cached.audio, contentType: cached.contentType };
  }
  const timeoutMs = options.timeoutMs ?? Number(env.HOWL_TTS_TIMEOUT_MS ?? 30_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${base}/synthesize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        ok: false,
        code: 'TTS_ERROR',
        message: `语音引擎返回 ${response.status}`,
      };
    }
    const audio = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get('content-type') ?? 'audio/wav';
    options.cache?.set(cacheKey, { audio, contentType });
    return {
      ok: true,
      audio,
      contentType,
    };
  } catch (cause) {
    const name = cause instanceof Error ? cause.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, code: 'TTS_TIMEOUT', message: '语音引擎超时' };
    }
    return {
      ok: false,
      code: 'TTS_UNAVAILABLE',
      message: cause instanceof Error ? cause.message : '语音引擎不可用',
    };
  }
}
