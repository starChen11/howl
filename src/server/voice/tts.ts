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

export function isVoiceTtsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.HOWL_TTS_URL ?? '').trim() !== '';
}

export async function synthesizeVoice(
  request: TtsRequest,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<TtsResult> {
  const env = options.env ?? process.env;
  const base = (env.HOWL_TTS_URL ?? '').trim().replace(/\/$/, '');
  if (base === '') {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置语音引擎' };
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
    return {
      ok: true,
      audio,
      contentType: response.headers.get('content-type') ?? 'audio/wav',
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
