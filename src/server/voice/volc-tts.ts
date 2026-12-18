/**
 * 火山引擎 Seed TTS 3.0 云端 provider（RFC-030 / CR-025）。
 *
 * 官方接口：单向流式语音合成（HTTP）
 *   POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming
 * 响应是 JSONL：ready / audio(base64) / final（可选 alignment / error）。
 *
 * 只由服务端调用；VOLC_TTS_API_KEY 只放 X-Api-Key，不写日志、不进错误消息。
 */
import type { TtsRequest, TtsResult } from './tts';
import type { VoicePackId } from './voice-pack';

export const SEED_TTS_BASE_URL = 'https://voice.cn-beijing.volces.com';
export const SEED_TTS_DEFAULT_MODEL = 'doubao-seed-tts-3.0';
export const SEED_TTS_OUTPUT_FORMAT = {
  format: 'mp3',
  sample_rate: 24000,
  bit_rate: 64000,
} as const;

/**
 * 2026-12-18 CR-025 后续：10 条 Seed TTS 3.0 复刻声线全部成功
 * （voice_clone HTTP 200、status 2、model_type 5）。这里只是**云端声线池的逻辑顺序**；
 * 对应的 10 个 `S_...` 值由 `.env` 的 `VOLC_TTS_VOICE_IDS` 按这个顺序提供（CR-027）：
 * 逗号分隔、必须恰好 10 个互异非空值，运行时由 `volcTtsVoiceMap(env)` 解析。
 * 每局 8 个 AI 只从这 10 条里抽 8 条互异，不能抽到未映射的 vpack-11..20 再回退同一
 * `VOLC_TTS_VOICE_ID`。本地 fallback 仍用 RFC-029 的 20 条内置参考声线包。
 */
export const SEED_TTS_MAPPED_VOICE_IDS = [
  'vpack-01',
  'vpack-02',
  'vpack-03',
  'vpack-04',
  'vpack-05',
  'vpack-06',
  'vpack-07',
  'vpack-08',
  'vpack-09',
  'vpack-10',
] as const satisfies readonly VoicePackId[];

export type SeedTtsMappedVoiceId = (typeof SEED_TTS_MAPPED_VOICE_IDS)[number];

export type SeedTtsVoiceMap = Readonly<Record<SeedTtsMappedVoiceId, string>>;

export type VolcTtsVoiceConfig =
  | { ok: true; map: SeedTtsVoiceMap }
  | { ok: false; reason: 'missing' | 'count' | 'empty' | 'duplicate' };

/**
 * 解析 `VOLC_TTS_VOICE_IDS`：逗号分隔、按 vpack-01…vpack-10 顺序、必须恰好 10 个互异非空值。
 * 每种失败都返回明确 reason；缺省 / 数量不对 / 空项 / 重复都算配置错误，不补默认值。
 */
export function volcTtsVoiceConfig(env: NodeJS.ProcessEnv = process.env): VolcTtsVoiceConfig {
  const raw = env.VOLC_TTS_VOICE_IDS;
  if (raw === undefined || raw.trim() === '') return { ok: false, reason: 'missing' };
  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length !== SEED_TTS_MAPPED_VOICE_IDS.length) return { ok: false, reason: 'count' };
  if (parts.some((part) => part === '')) return { ok: false, reason: 'empty' };
  if (new Set(parts).size !== parts.length) return { ok: false, reason: 'duplicate' };
  const map = {} as Record<SeedTtsMappedVoiceId, string>;
  SEED_TTS_MAPPED_VOICE_IDS.forEach((voiceId, index) => {
    map[voiceId] = parts[index] as string;
  });
  return { ok: true, map };
}

/** env 里的 10 条映射；缺省 / 数量不对 / 空项 / 重复一律 null（调用方必须 fail-safe）。 */
export function volcTtsVoiceMap(env: NodeJS.ProcessEnv = process.env): SeedTtsVoiceMap | null {
  const parsed = volcTtsVoiceConfig(env);
  return parsed.ok ? parsed.map : null;
}

/** 只有 env 映射合法时才返回 vpack-01…vpack-10 逻辑池；否则 null。 */
export function volcTtsVoicePool(
  env: NodeJS.ProcessEnv = process.env,
): typeof SEED_TTS_MAPPED_VOICE_IDS | null {
  return volcTtsVoiceMap(env) === null ? null : SEED_TTS_MAPPED_VOICE_IDS;
}

export interface SeedTtsOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function seedTtsModel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.VOLC_TTS_MODEL ?? '').trim() || SEED_TTS_DEFAULT_MODEL;
}

/**
 * 先用 env 解析出的 vpack→Seed 映射；仅直接用未映射 voiceId（voice-<persona>、
 * vpack-11…20）时才回退 `VOLC_TTS_VOICE_ID`。env 映射缺失/非法时，逻辑池
 * vpack-01…10 返回 undefined，绝不落回同一单声线给 8 席。
 */
export function resolveSeedTtsVoiceId(
  voiceId: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const mapped = volcTtsVoiceMap(env)?.[voiceId as SeedTtsMappedVoiceId]?.trim();
  if (mapped !== undefined && mapped !== '') return mapped;
  if ((SEED_TTS_MAPPED_VOICE_IDS as readonly string[]).includes(voiceId)) return undefined;
  const fallback = (env.VOLC_TTS_VOICE_ID ?? '').trim();
  return fallback === '' ? undefined : fallback;
}

export function seedTtsRequestBody(
  request: TtsRequest,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, unknown> {
  return {
    text: request.text,
    model_id: seedTtsModel(env),
    voice_settings: { instructions: [request.instruction] },
    output_format: { ...SEED_TTS_OUTPUT_FORMAT },
    enable_subtitle: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeBase64Audio(value: unknown): Uint8Array | null {
  if (typeof value !== 'string') return null;
  const compact = value.replace(/\s+/g, '');
  if (compact.length === 0 || compact.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) return null;
  if (compact.includes('=') && compact.length % 4 !== 0) return null;
  const bytes = Buffer.from(compact, 'base64');
  if (bytes.length === 0) return null;
  return new Uint8Array(bytes);
}

export type SeedTtsStreamResult = { ok: true; audio: Uint8Array } | { ok: false; message: string };

/**
 * 从 HTTP 响应体逐块读 JSONL 并拼接音频。
 *
 * 不把整条流 `text()`：一行 JSON 可能跨 chunk；音频分片必须按到达顺序 base64 解码后
 * 拼接。缺 final / 空音频 / 坏数据都判失败，不返回半截音频。
 */
export async function readSeedTtsAudioStream(
  stream: NonNullable<Response['body']>,
): Promise<SeedTtsStreamResult> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawFinal = false;
  let failure: string | null = null;
  const parts: Uint8Array[] = [];
  let totalBytes = 0;

  const handleLine = (line: string): void => {
    if (line.trim() === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      failure = '语音引擎返回了无法解析的数据';
      return;
    }
    if (!isRecord(parsed) || typeof parsed['event'] !== 'string') {
      failure = '语音引擎返回了无法解析的数据';
      return;
    }
    const event = parsed['event'];
    if (event === 'audio') {
      const chunk = decodeBase64Audio(parsed['audio']);
      if (chunk === null) {
        failure = '语音引擎返回了无效音频';
        return;
      }
      parts.push(chunk);
      totalBytes += chunk.length;
      return;
    }
    if (event === 'final') {
      sawFinal = true;
      return;
    }
    if (event === 'error') {
      failure = '语音引擎返回错误';
    }
    // ready / alignment / 将来新增的未知事件：忽略。
  };

  try {
    while (failure === null) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline === -1) break;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        handleLine(line);
        if (failure !== null) break;
      }
    }
    if (failure === null) {
      buffer += decoder.decode();
      if (buffer.trim() !== '') handleLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (failure !== null) return { ok: false, message: failure };
  if (!sawFinal) return { ok: false, message: '语音引擎流提前结束' };
  if (totalBytes === 0) return { ok: false, message: '语音引擎返回了空音频' };

  const audio = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of parts) {
    audio.set(part, offset);
    offset += part.length;
  }
  return { ok: true, audio };
}

export async function synthesizeSeedTts(
  request: TtsRequest,
  options: SeedTtsOptions = {},
): Promise<TtsResult> {
  const env = options.env ?? process.env;
  const apiKey = (env.VOLC_TTS_API_KEY ?? '').trim();
  if (apiKey === '') {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置火山引擎 TTS API Key' };
  }
  if (volcTtsVoiceMap(env) === null) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '云端声线配置缺失或格式错误' };
  }
  const voiceId = resolveSeedTtsVoiceId(request.voiceId, env);
  if (voiceId === undefined) {
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '未配置云端声线' };
  }
  const timeoutMs = options.timeoutMs ?? Number(env.HOWL_TTS_TIMEOUT_MS ?? 30_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(
      `${SEED_TTS_BASE_URL}/api/v3/text-to-speech/${encodeURIComponent(voiceId)}/streaming`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Api-Key': apiKey,
        },
        body: JSON.stringify(seedTtsRequestBody(request, env)),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!response.ok) {
      return { ok: false, code: 'TTS_ERROR', message: `语音引擎返回 ${response.status}` };
    }
    if (response.body === null) {
      return { ok: false, code: 'TTS_ERROR', message: '语音引擎返回了空响应' };
    }
    const parsed = await readSeedTtsAudioStream(response.body);
    if (!parsed.ok) return { ok: false, code: 'TTS_ERROR', message: parsed.message };
    return { ok: true, audio: parsed.audio, contentType: 'audio/mpeg' };
  } catch (cause) {
    const name = cause instanceof Error ? cause.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, code: 'TTS_TIMEOUT', message: '语音引擎超时' };
    }
    return { ok: false, code: 'TTS_UNAVAILABLE', message: '语音引擎不可用' };
  }
}
