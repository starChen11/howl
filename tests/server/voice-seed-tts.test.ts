import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SEED_TTS_BASE_URL,
  SEED_TTS_DEFAULT_MODEL,
  SEED_TTS_MAPPED_VOICE_IDS,
  resolveSeedTtsVoiceId,
  seedTtsRequestBody,
  synthesizeSeedTts,
  volcTtsVoiceConfig,
  volcTtsVoiceMap,
  volcTtsVoicePool,
} from '@server/voice/volc-tts';
import { createVoiceTtsCache, isVoiceTtsConfigured, synthesizeVoice } from '@server/voice/tts';
import { VOICE_PACK_IDS, loadVoicePack, voiceAssignmentsForGame } from '@server/voice/voice-pack';

import { VOICE_PACK_DIR, voiceGameState } from '../helpers/voice-pack';
import {
  TEST_SEED_VOICE_IDS,
  TEST_SEED_VOICE_MAP,
  TEST_VOLC_TTS_VOICE_IDS,
} from '../helpers/voice-seed-env';

const CLOUD_ENV = {
  VOLC_TTS_API_KEY: 'test-key-not-real',
  VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
  VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK',
} as const;

const REQUEST = { text: '你好，二号。', voiceId: 'vpack-01', instruction: '自然陈述' };

const loadedPack = loadVoicePack(VOICE_PACK_DIR);
if (!loadedPack.ok) throw new Error(`real voice pack invalid: ${loadedPack.reason}`);
const realPack = loadedPack.pack;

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

    expect(calledUrl).toBe(
      `${SEED_TTS_BASE_URL}/api/v3/text-to-speech/${TEST_SEED_VOICE_MAP['vpack-01']}/streaming`,
    );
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
    const encoded = resolveSeedTtsVoiceId('vpack-01', {
      VOLC_TTS_VOICE_IDS: ['voice/with space', ...TEST_SEED_VOICE_IDS.slice(1)].join(','),
    });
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

  it('没有 key 或未映射且无兜底声线时不发 fetch', async () => {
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
      await synthesizeVoice(
        { ...REQUEST, voiceId: 'vpack-11' },
        {
          env: { ...CLOUD_ENV, VOLC_TTS_VOICE_ID: '' },
          fetchImpl,
        },
      ),
    ).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    expect(called).toBe(0);
  });
});

describe('RFC-030 · 缓存与隔离', () => {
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
});

describe('RFC-030 · env 配置的 10 条 Seed 声线映射与云端 10 抽 8 声线池', () => {
  const VALID_VOICE_ENV = { VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS } as const;

  function seedIdOf(voiceId: string): string {
    const id = resolveSeedTtsVoiceId(voiceId, VALID_VOICE_ENV);
    if (id === undefined) throw new Error(`voice ${voiceId} 没有 Seed 声线`);
    return id;
  }

  it('VOLC_TTS_VOICE_IDS 按 vpack-01..10 顺序解析为 10 条互异 S_TEST_ 值（去两端空白）', () => {
    expect(SEED_TTS_MAPPED_VOICE_IDS).toEqual([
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
    ]);
    expect(
      volcTtsVoiceConfig({ VOLC_TTS_VOICE_IDS: ` ${TEST_SEED_VOICE_IDS.join(' , ')} ` }),
    ).toEqual({ ok: true, map: TEST_SEED_VOICE_MAP });
    expect(volcTtsVoiceMap(VALID_VOICE_ENV)).toEqual(TEST_SEED_VOICE_MAP);
    expect(volcTtsVoicePool(VALID_VOICE_ENV)).toBe(SEED_TTS_MAPPED_VOICE_IDS);

    const seeds = Object.values(TEST_SEED_VOICE_MAP);
    expect(seeds).toHaveLength(10);
    expect(new Set(seeds).size).toBe(10);
    for (const seed of seeds) expect(seed).toMatch(/^S_TEST_/);
    for (const [voiceId, seed] of Object.entries(TEST_SEED_VOICE_MAP)) {
      expect(seedIdOf(voiceId)).toBe(seed);
    }

    // 未映射的 vpack-11..20 / 旧 voice-<persona> 只在显式传入时才走兼容单声线兜底。
    for (let index = 11; index <= 20; index += 1) {
      const voiceId = `vpack-${String(index).padStart(2, '0')}`;
      expect(SEED_TTS_MAPPED_VOICE_IDS as readonly string[]).not.toContain(voiceId);
      expect(
        resolveSeedTtsVoiceId(voiceId, {
          ...VALID_VOICE_ENV,
          VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK',
        }),
      ).toBe('S_TEST_FALLBACK');
    }
    expect(
      resolveSeedTtsVoiceId('voice-careful', {
        ...VALID_VOICE_ENV,
        VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK',
      }),
    ).toBe('S_TEST_FALLBACK');
  });

  it.each([
    ['缺省', {}, 'missing'],
    ['只有空白', { VOLC_TTS_VOICE_IDS: '   ' }, 'missing'],
    ['只有 9 条', { VOLC_TTS_VOICE_IDS: TEST_SEED_VOICE_IDS.slice(0, 9).join(',') }, 'count'],
    [
      '11 条',
      { VOLC_TTS_VOICE_IDS: [...TEST_SEED_VOICE_IDS, 'S_TEST_VOICE_11'].join(',') },
      'count',
    ],
    [
      '含空项',
      {
        VOLC_TTS_VOICE_IDS: [...TEST_SEED_VOICE_IDS.slice(0, 8), '', TEST_SEED_VOICE_IDS[9]].join(
          ',',
        ),
      },
      'empty',
    ],
    [
      '重复值',
      {
        VOLC_TTS_VOICE_IDS: [...TEST_SEED_VOICE_IDS.slice(0, 9), TEST_SEED_VOICE_IDS[0]].join(','),
      },
      'duplicate',
    ],
  ] as const)('%s → 配置错误（%s），不静默兜底', (_name, env, reason) => {
    expect(volcTtsVoiceConfig(env)).toEqual({ ok: false, reason });
    expect(volcTtsVoiceMap(env)).toBeNull();
    expect(volcTtsVoicePool(env)).toBeNull();
    expect(
      resolveSeedTtsVoiceId('vpack-01', { ...env, VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK' }),
    ).toBeUndefined();
  });

  it('配置缺省/格式错/重复时云端 fail-safe：不可用、不发 fetch、绝不拿 VOLC_TTS_VOICE_ID 给 8 席', async () => {
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return jsonlResponse(successfulLines([1]));
    }) as typeof fetch;
    const invalidEnvs = [
      { VOLC_TTS_API_KEY: 'test-key', VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK' },
      {
        VOLC_TTS_API_KEY: 'test-key',
        VOLC_TTS_VOICE_IDS: 'S_TEST_SHORT',
        VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK',
      },
      {
        VOLC_TTS_API_KEY: 'test-key',
        VOLC_TTS_VOICE_IDS: [...TEST_SEED_VOICE_IDS.slice(0, 9), TEST_SEED_VOICE_IDS[0]].join(','),
        VOLC_TTS_VOICE_ID: 'S_TEST_FALLBACK',
      },
    ];
    for (const env of invalidEnvs) {
      expect(isVoiceTtsConfigured(env)).toBe(false);
      expect(await synthesizeVoice(REQUEST, { env, fetchImpl })).toMatchObject({
        ok: false,
        code: 'TTS_UNAVAILABLE',
      });
    }
    expect(called).toBe(0);
    expect(isVoiceTtsConfigured(CLOUD_ENV)).toBe(true);
  });

  it('云端每局只从 10 条已配置声线抽 8：S_TEST_ 声线互异、无重复、同局稳定、跨局可换', () => {
    const patterns = new Set<string>();
    const mappedSeeds = new Set<string>(Object.values(TEST_SEED_VOICE_MAP));
    const pool = volcTtsVoicePool(VALID_VOICE_ENV);
    if (pool === null) throw new Error('env 声线池未配置');
    for (let index = 0; index < 60; index += 1) {
      const state = voiceGameState(`game-cloud-mapped-${index}`);
      const assignments = voiceAssignmentsForGame(realPack, state, pool);
      expect(assignments).toHaveLength(8);

      const voiceIds = assignments.map((item) => item.voiceId);
      expect(new Set(voiceIds).size).toBe(8);
      for (const voiceId of voiceIds) {
        expect(SEED_TTS_MAPPED_VOICE_IDS as readonly string[]).toContain(voiceId);
        expect(voiceId).toMatch(/^vpack-(0[1-9]|10)$/);
      }

      const seedIds = voiceIds.map(seedIdOf);
      expect(new Set(seedIds).size).toBe(8);
      for (const seedId of seedIds) {
        expect(seedId).toMatch(/^S_TEST_/);
        expect(mappedSeeds.has(seedId)).toBe(true);
        expect(seedId).not.toBe('S_TEST_FALLBACK');
      }

      expect(voiceAssignmentsForGame(realPack, state, pool)).toEqual(assignments);
      expect(voiceAssignmentsForGame(realPack, JSON.parse(JSON.stringify(state)), pool)).toEqual(
        assignments,
      );
      patterns.add(assignments.map((item) => `${item.seat}:${item.voiceId}`).join(','));
    }
    expect(patterns.size).toBeGreaterThan(1);
  });

  it('本地 fallback 默认仍用 20 条内置包抽 8，不受云端 10 条池缩小影响', () => {
    let sawUnmappedLocalId = false;
    for (let index = 0; index < 40; index += 1) {
      const state = voiceGameState(`game-local-20-${index}`);
      const local = voiceAssignmentsForGame(realPack, state);
      expect(local).toHaveLength(8);
      expect(new Set(local.map((item) => item.voiceId)).size).toBe(8);
      for (const item of local) expect(VOICE_PACK_IDS).toContain(item.voiceId);
      if (
        local.some(
          (item) => !(SEED_TTS_MAPPED_VOICE_IDS as readonly string[]).includes(item.voiceId),
        )
      )
        sawUnmappedLocalId = true;
    }
    expect(sawUnmappedLocalId).toBe(true);
  });
});
