import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SEED_TTS_BASE_URL,
  SEED_TTS_DEFAULT_MODEL,
  SEED_TTS_VOICE_MAP,
  resolveSeedTtsVoiceId,
  seedTtsRequestBody,
  synthesizeSeedTts,
} from '@server/voice/volc-tts';
import { createVoiceTtsCache, synthesizeVoice } from '@server/voice/tts';

const CLOUD_ENV = {
  VOLC_TTS_API_KEY: 'test-key-not-real',
  VOLC_TTS_VOICE_ID: 'S_TEST_VOICE',
} as const;

const REQUEST = { text: '你好，二号。', voiceId: 'vpack-01', instruction: '自然陈述' };

function streamOfChunks(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function jsonlStream(lines: readonly string[], chunkSize = 13): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(`${lines.join('\n')}\n`);
  const chunks: Uint8Array[] = [];
  for (let index = 0; index < bytes.length; index += chunkSize) {
    chunks.push(bytes.slice(index, index + chunkSize));
  }
  return streamOfChunks(chunks);
}

function jsonlResponse(lines: readonly string[], chunkSize = 13): Response {
  return new Response(jsonlStream(lines, chunkSize), {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function audioEvent(bytes: readonly number[]): string {
  return JSON.stringify({ event: 'audio', audio: Buffer.from(bytes).toString('base64') });
}

function successfulLines(first: readonly number[], second: readonly number[] = []): string[] {
  return [
    JSON.stringify({ event: 'ready', session_id: '会话-测试' }),
    audioEvent(first),
    JSON.stringify({ event: 'alignment', words: [] }),
    ...(second.length === 0 ? [] : [audioEvent(second)]),
    JSON.stringify({
      event: 'final',
      is_final: true,
      reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
    }),
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('RFC-030 · Seed TTS 3.0 request contract', () => {
  it('默认云端：官方 URL、X-Api-Key、严格 body、分块 JSONL、按序拼接 audio 并返回 audio/mpeg', async () => {
    let calledUrl = '';
    let calledInit: RequestInit | undefined;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calledUrl = String(input);
      calledInit = init;
      return jsonlResponse(successfulLines([0, 1, 2], [3, 4]), 7);
    }) as typeof fetch;

    const result = await synthesizeVoice(REQUEST, { env: CLOUD_ENV, fetchImpl });

    expect(calledUrl).toBe(`${SEED_TTS_BASE_URL}/api/v3/text-to-speech/S_TEST_VOICE/streaming`);
    const headers = new Headers(calledInit?.headers);
    expect(headers.get('x-api-key')).toBe(CLOUD_ENV.VOLC_TTS_API_KEY);
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calledInit?.body))).toEqual({
      text: REQUEST.text,
      model_id: SEED_TTS_DEFAULT_MODEL,
      voice_settings: { instructions: [REQUEST.instruction] },
      output_format: { format: 'mp3', sample_rate: 24000, bit_rate: 64000 },
      enable_subtitle: false,
    });
    expect(String(calledInit?.body)).not.toContain(CLOUD_ENV.VOLC_TTS_API_KEY);
    expect(calledUrl).not.toContain(CLOUD_ENV.VOLC_TTS_API_KEY);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect([...result.audio]).toEqual([0, 1, 2, 3, 4]);
      expect(result.contentType).toBe('audio/mpeg');
    }
  });

  it('VOLC_TTS_MODEL 覆盖默认 model_id；voice_id 做路径编码；缺 instruction 时仍传数组', () => {
    expect(
      seedTtsRequestBody(REQUEST, {
        VOLC_TTS_MODEL: '  custom-seed-model  ',
      }),
    ).toMatchObject({ model_id: 'custom-seed-model' });
    expect(seedTtsRequestBody({ ...REQUEST, instruction: '' }, {})).toMatchObject({
      voice_settings: { instructions: [''] },
    });
    const encoded = resolveSeedTtsVoiceId(
      'vpack-01',
      { VOLC_TTS_VOICE_ID: 'voice/with space' },
      { 'vpack-01': 'voice/with space' },
    );
    expect(encoded).toBe('voice/with space');
  });
});

describe('RFC-030 · JSONL 流错误与超时', () => {
  function fetchReturning(lines: readonly string[]): typeof fetch {
    return (async () => jsonlResponse(lines)) as typeof fetch;
  }

  it.each([
    ['error 事件', [JSON.stringify({ event: 'error', error: { code: 'bad', message: 'x' } })]],
    ['坏 JSON', ['{"event":"audio"']],
    ['非法 base64', [JSON.stringify({ event: 'audio', audio: '***not-base64***' })]],
    ['缺 final', [audioEvent([1, 2])]],
    ['空音频', [JSON.stringify({ event: 'final', is_final: true })]],
  ])('%s → TTS_ERROR，不返回半截音频', async (_name, lines) => {
    const result = await synthesizeVoice(REQUEST, {
      env: CLOUD_ENV,
      fetchImpl: fetchReturning(lines),
    });
    expect(result).toMatchObject({ ok: false, code: 'TTS_ERROR' });
    if (result.ok === false) expect(result.message).not.toContain('bad');
  });

  it('非 2xx → TTS_ERROR 且不回传响应体；网络错 → TTS_UNAVAILABLE', async () => {
    const failed = await synthesizeVoice(REQUEST, {
      env: CLOUD_ENV,
      fetchImpl: (async () =>
        new Response(`upstream echoed ${CLOUD_ENV.VOLC_TTS_API_KEY}`, {
          status: 500,
        })) as typeof fetch,
    });
    expect(failed).toMatchObject({ ok: false, code: 'TTS_ERROR' });
    expect(JSON.stringify(failed)).not.toContain(CLOUD_ENV.VOLC_TTS_API_KEY);

    const offline = await synthesizeVoice(REQUEST, {
      env: CLOUD_ENV,
      fetchImpl: (async () => {
        throw new TypeError(`fetch failed ${CLOUD_ENV.VOLC_TTS_API_KEY}`);
      }) as typeof fetch,
    });
    expect(offline).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    expect(JSON.stringify(offline)).not.toContain(CLOUD_ENV.VOLC_TTS_API_KEY);
  });

  it('AbortSignal 超时 → TTS_TIMEOUT', async () => {
    const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'TimeoutError';
          reject(error);
        });
      });
    }) as typeof fetch;
    const result = await synthesizeVoice(REQUEST, {
      env: CLOUD_ENV,
      fetchImpl,
      timeoutMs: 5,
    });
    expect(result).toMatchObject({ ok: false, code: 'TTS_TIMEOUT' });
  });

  it('没有 key 或没有可解析声线时不发 fetch', async () => {
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return jsonlResponse(successfulLines([1]));
    }) as typeof fetch;
    expect(
      await synthesizeVoice(REQUEST, {
        env: { VOLC_TTS_VOICE_ID: 'S_TEST_VOICE' },
        fetchImpl,
      }),
    ).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    expect(
      await synthesizeVoice(REQUEST, {
        env: { VOLC_TTS_API_KEY: 'test-key', VOLC_TTS_VOICE_ID: '' },
        fetchImpl,
      }),
    ).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    expect(called).toBe(0);
  });
});

describe('RFC-030 · 缓存、隔离与映射缺口', () => {
  it('同请求命中缓存；换 instruction/text/provider 会重新请求；失败不缓存', async () => {
    const cache = createVoiceTtsCache();
    let cloudCalls = 0;
    let localCalls = 0;
    const fetchImpl = (async (input: string | URL | Request) => {
      if (String(input).endsWith('/synthesize')) {
        localCalls += 1;
        return new Response(new Uint8Array([9]), { headers: { 'content-type': 'audio/wav' } });
      }
      cloudCalls += 1;
      return jsonlResponse(successfulLines([cloudCalls]));
    }) as typeof fetch;
    const env = { ...CLOUD_ENV, HOWL_TTS_URL: 'http://127.0.0.1:8765' };
    await synthesizeVoice(REQUEST, { env, fetchImpl, cache });
    await synthesizeVoice(REQUEST, { env, fetchImpl, cache });
    expect(cloudCalls).toBe(1);
    await synthesizeVoice({ ...REQUEST, instruction: '激动' }, { env, fetchImpl, cache });
    expect(cloudCalls).toBe(2);
    await synthesizeVoice({ ...REQUEST, text: '另一句' }, { env, fetchImpl, cache });
    expect(cloudCalls).toBe(3);
    await synthesizeVoice(REQUEST, {
      env: { ...env, HOWL_TTS_PROVIDER: 'local' },
      fetchImpl,
      cache,
    });
    expect(localCalls).toBe(1);
    expect(cloudCalls).toBe(3);

    const failCache = createVoiceTtsCache();
    let attempts = 0;
    const flaky = (async () => {
      attempts += 1;
      if (attempts === 1) return new Response('nope', { status: 500 });
      return jsonlResponse(successfulLines([7]));
    }) as typeof fetch;
    expect(
      await synthesizeVoice(REQUEST, { env: CLOUD_ENV, fetchImpl: flaky, cache: failCache }),
    ).toMatchObject({ ok: false, code: 'TTS_ERROR' });
    expect(
      await synthesizeVoice(REQUEST, { env: CLOUD_ENV, fetchImpl: flaky, cache: failCache }),
    ).toMatchObject({ ok: true });
    expect(attempts).toBe(2);
  });

  it('key 不进日志/结果；非 2xx 的响应体也不回传', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await synthesizeSeedTts(REQUEST, {
      env: CLOUD_ENV,
      fetchImpl: (async () =>
        new Response(`泄露? ${CLOUD_ENV.VOLC_TTS_API_KEY}`, { status: 401 })) as typeof fetch,
    });
    expect(JSON.stringify(result)).not.toContain(CLOUD_ENV.VOLC_TTS_API_KEY);
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it('映射表故意为空（TODO 缺口）：20 条 vpack 全部回退同一 VOLC_TTS_VOICE_ID，F65 AC2 未验收', () => {
    expect(SEED_TTS_VOICE_MAP).toEqual({});
    for (let index = 1; index <= 20; index += 1) {
      const voiceId = `vpack-${String(index).padStart(2, '0')}`;
      expect(resolveSeedTtsVoiceId(voiceId, { VOLC_TTS_VOICE_ID: 'S_TEST_VOICE' })).toBe(
        'S_TEST_VOICE',
      );
    }
    expect(
      resolveSeedTtsVoiceId(
        'vpack-01',
        { VOLC_TTS_VOICE_ID: 'fallback' },
        { 'vpack-01': 'mapped' },
      ),
    ).toBe('mapped');
    expect(
      resolveSeedTtsVoiceId(
        'vpack-02',
        { VOLC_TTS_VOICE_ID: 'fallback' },
        { 'vpack-01': 'mapped' },
      ),
    ).toBe('fallback');
  });
});
