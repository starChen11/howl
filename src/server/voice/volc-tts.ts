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

export const SEED_TTS_BASE_URL = 'https://voice.cn-beijing.volces.com';
export const SEED_TTS_DEFAULT_MODEL = 'doubao-seed-tts-3.0';
export const SEED_TTS_OUTPUT_FORMAT = {
  format: 'mp3',
  sample_rate: 24000,
  bit_rate: 64000,
} as const;

/**
 * TODO(CR-025 / RFC-030): 20 条 vpack-NN → Seed TTS 3.0 声线 ID 的映射**尚未提供**。
 *
 * 本表现在故意为空：所有 `vpack-NN` 都回退 `VOLC_TTS_VOICE_ID`，整局只有一条声线，
 * 因此 F65 AC2「8 个 AI 彼此可区分的声线」**尚未验收**。补映射时逐条填写，并用
 * 「8 席互异」断言锁住；不要用同一个 ID 填满 20 条来冒充完成。
 */
export const SEED_TTS_VOICE_MAP: Readonly<Record<string, string>> = {};

export interface SeedTtsOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function seedTtsModel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.VOLC_TTS_MODEL ?? '').trim() || SEED_TTS_DEFAULT_MODEL;
}

/** 先查 20 条声线映射（当前为空）；未命中则回退固定的 VOLC_TTS_VOICE_ID。 */
export function resolveSeedTtsVoiceId(
  voiceId: string,
  env: NodeJS.ProcessEnv = process.env,
  mapping: Readonly<Record<string, string>> = SEED_TTS_VOICE_MAP,
): string | undefined {
  const mapped = mapping[voiceId]?.trim();
  if (mapped !== undefined && mapped !== '') return mapped;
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
