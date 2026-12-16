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
// AC-12：不用模块级 Map 当存储；普通记录只做进程内、可丢的结果缓存。
const audioCache: Record<string, { audio: Uint8Array; contentType: string }> = Object.create(null);

export function clearVoiceTtsCache(): void {
  for (const key of Object.keys(audioCache)) delete audioCache[key];
}

export function isVoiceTtsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.HOWL_TTS_ENABLED ?? '').trim().toLowerCase();
  if (['0', 'false', 'off'].includes(flag)) return false;
  if (['1', 'true', 'on'].includes(flag)) return true;
  return (env.HOWL_TTS_URL ?? '').trim() !== '';
}

export async function synthesizeVoice(
  request: TtsRequest,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<TtsResult> {
  const env = options.env ?? process.env;
  if (!isVoiceTtsConfigured(env)) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置语音引擎' };
  }
  const base = (env.HOWL_TTS_URL ?? '').trim().replace(/\/$/, '') || DEFAULT_TTS_URL;
  const cacheKey = `${base}\n${request.voiceId}\n${request.instruction}\n${request.text}`;
  const cached: { audio: Uint8Array; contentType: string } | undefined = audioCache[cacheKey];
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
    audioCache[cacheKey] = { audio, contentType };
    if (Object.keys(audioCache).length > TTS_CACHE_LIMIT) {
      const oldest = Object.keys(audioCache)[0];
      if (oldest !== undefined) delete audioCache[oldest];
    }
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
