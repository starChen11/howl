/**
 * 语音合成入口（RFC-030 / CR-028）。
 *
 * 云端火山引擎 Seed TTS 3.0 是唯一 TTS 引擎（见 volc-tts.ts）；本地 CosyVoice
 * sidecar 已按 CR-028 整体删除。只由服务端调用；配置与超时都不进 client build。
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

/**
 * 云端 TTS 是否已配置：必须同时有 `VOLC_TTS_API_KEY` 与合法的
 * `VOLC_TTS_VOICE_IDS`（恰好 10 个互异非空值）。缺任一项都 false，调用方走
 * 文字回退；不会退回任何本地引擎或单声线兜底。
 */
export function isVoiceTtsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.VOLC_TTS_API_KEY ?? '').trim() !== '' && volcTtsVoiceMap(env) !== null;
}

function voiceCacheKey(request: TtsRequest, env: NodeJS.ProcessEnv): string {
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

export async function synthesizeVoice(
  request: TtsRequest,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    signal?: AbortSignal;
    cache?: VoiceTtsCache;
  } = {},
): Promise<TtsResult> {
  const env = options.env ?? process.env;
  if (!isVoiceTtsConfigured(env)) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置云端语音引擎' };
  }
  const cacheKey = voiceCacheKey(request, env);
  const cached = options.cache?.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, audio: cached.audio, contentType: cached.contentType };
  }
  const timeoutMs = options.timeoutMs ?? Number(env.HOWL_TTS_TIMEOUT_MS ?? 30_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  const result = await synthesizeSeedTts(request, {
    env,
    fetchImpl,
    timeoutMs,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (result.ok)
    options.cache?.set(cacheKey, { audio: result.audio, contentType: result.contentType });
  return result;
}
