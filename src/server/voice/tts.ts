/**
 * 语音合成 provider 入口（RFC-027 / RFC-030）。
 *
 * 默认：火山引擎 Seed TTS 3.0 云端（见 volc-tts.ts）。
 * 可选：本地 CosyVoice 3 sidecar（RFC-027 developer fallback；HOWL_TTS_PROVIDER=local）。
 * 只由服务端调用；模型地址与超时都是服务端配置，不进 client build。
 */
import {
  SEED_TTS_BASE_URL,
  resolveSeedTtsVoiceId,
  seedTtsModel,
  synthesizeSeedTts,
  volcTtsVoiceMap,
} from './volc-tts';

export interface TtsRequest {
  text: string;
  voiceId: string;
  instruction: string;
}

export type TtsResult =
  | { ok: true; audio: Uint8Array; contentType: string }
  | { ok: false; code: 'TTS_UNAVAILABLE' | 'TTS_TIMEOUT' | 'TTS_ERROR'; message: string };

export type TtsProvider = 'volc' | 'local';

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

function localBaseUrl(env: NodeJS.ProcessEnv): string {
  return (env.HOWL_TTS_URL ?? '').trim().replace(/\/$/, '') || DEFAULT_TTS_URL;
}

/**
 * RFC-030 / CR-025 provider 选择。
 *
 * - 有 `VOLC_TTS_API_KEY` 时默认云端（旧 `HOWL_TTS_URL` 不能抢回默认）；
 * - `HOWL_TTS_PROVIDER=local` 显式选择本地 developer fallback；
 * - 没有云端 key 时沿用旧 `HOWL_TTS_URL` / `HOWL_TTS_ENABLED=1` 本地路径；
 * - `HOWL_TTS_ENABLED=0/false/off` 关闭所有 TTS（云端或本地）。
 */
export function resolveTtsProvider(env: NodeJS.ProcessEnv = process.env): TtsProvider | null {
  const flag = (env.HOWL_TTS_ENABLED ?? '').trim().toLowerCase();
  if (['0', 'false', 'off'].includes(flag)) return null;
  const selector = (env.HOWL_TTS_PROVIDER ?? '').trim().toLowerCase();
  const hasVolcKey = (env.VOLC_TTS_API_KEY ?? '').trim() !== '';
  if (selector === 'local' || selector === 'mlx' || selector === 'sidecar') return 'local';
  if (selector === 'volc' || selector === 'seed' || selector === 'volcengine') {
    return hasVolcKey ? 'volc' : null;
  }
  if (hasVolcKey) return 'volc';
  if (['1', 'true', 'on'].includes(flag)) return 'local';
  if ((env.HOWL_TTS_URL ?? '').trim() !== '') return 'local';
  return null;
}

export function isVoiceTtsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const provider = resolveTtsProvider(env);
  if (provider === 'volc') return volcTtsVoiceMap(env) !== null;
  return provider !== null;
}

function voiceCacheKey(provider: TtsProvider, request: TtsRequest, env: NodeJS.ProcessEnv): string {
  if (provider === 'volc') {
    return [
      'volc',
      SEED_TTS_BASE_URL,
      seedTtsModel(env),
      resolveSeedTtsVoiceId(request.voiceId, env) ?? '',
      request.voiceId,
      request.instruction,
      request.text,
    ].join('\n');
  }
  return ['local', localBaseUrl(env), request.voiceId, request.instruction, request.text].join(
    '\n',
  );
}

async function synthesizeLocalVoice(
  request: TtsRequest,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<TtsResult> {
  const base = localBaseUrl(env);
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
    return { ok: true, audio, contentType };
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
  const provider = resolveTtsProvider(env);
  if (provider === null) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置语音引擎' };
  }
  if (provider === 'volc' && volcTtsVoiceMap(env) === null) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '云端声线配置缺失或格式错误' };
  }
  const cacheKey = voiceCacheKey(provider, request, env);
  const cached = options.cache?.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, audio: cached.audio, contentType: cached.contentType };
  }
  const timeoutMs = options.timeoutMs ?? Number(env.HOWL_TTS_TIMEOUT_MS ?? 30_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  const result =
    provider === 'volc'
      ? await synthesizeSeedTts(request, { env, fetchImpl, timeoutMs })
      : await synthesizeLocalVoice(request, env, fetchImpl, timeoutMs);
  if (result.ok)
    options.cache?.set(cacheKey, { audio: result.audio, contentType: result.contentType });
  return result;
}
