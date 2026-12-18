import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { scriptedAgent } from '@server/ai/agent';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import type { EventEnvelope } from '@shared/events';
import { SEED_TTS_MAPPED_VOICE_IDS, resolveSeedTtsVoiceId } from '@server/voice/volc-tts';
import { voiceIdForSeatInGame, loadVoicePack } from '@server/voice/voice-pack';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';
import { VOICE_PACK_DIR } from '../helpers/voice-pack';
import { TEST_SEED_VOICE_MAP, TEST_VOLC_TTS_VOICE_IDS } from '../helpers/voice-seed-env';

async function harness() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const registry = new GameRegistry(store);
  const channels = new ChannelRegistry(bus);
  const loop = new GameLoop({ registry, channels, makeDecider: () => scriptedAgent });
  const app = await buildApp({ store, bus, channels, loop });
  return { app, registry };
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] ?? '';
}

async function createGame(app: Awaited<ReturnType<typeof buildApp>>) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { mode: 'slaughter-side', seed: 1, playerSeat: 1 },
  });
  return { gameId: created.json<{ gameId: string }>().gameId, cookie: cookieOf(created) };
}

/** 用一个 DAY_SPEECH 的合法 fixture 状态替换重放结果，避免为了路由测试手动跑完整局。 */
function useSpeechState() {
  const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
  state.phase = 'DAY_SPEECH';
  state.seats = state.seats.map((seat) =>
    seat.seat === 2 ? { ...seat, personaId: 'careful' } : seat,
  );
  // buildApp 会自己 new 一个 GameRegistry；改原型才能覆盖路由实际使用的实例。
  vi.spyOn(GameRegistry.prototype, 'stateOf').mockReturnValue(state);
  return state;
}

const loadedVoicePack = loadVoicePack(VOICE_PACK_DIR);
if (!loadedVoicePack.ok) throw new Error(`real voice pack invalid: ${loadedVoicePack.reason}`);
const realVoicePack = loadedVoicePack.pack;

/** 在已有事件流后追加一条 2 号 AI 发言，返回它的 seq。 */
async function appendSpeech(registry: GameRegistry, gameId: string, text: string): Promise<number> {
  const record = await registry.getGame(gameId);
  if (record === undefined) throw new Error('game missing');
  const seq = record.events.length + 1;
  const speech = {
    gameId,
    seq,
    ts: seq,
    type: 'SPEECH',
    visibleTo: 'public',
    payload: { seat: 2, text },
  } as EventEnvelope;
  await registry.appendEvents(record, [speech]);
  return seq;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('RFC-027 · voice synthesize route', () => {
  it('GET voiceTts 反映配置，POST 返回 WAV 并命中结果缓存', async () => {
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useSpeechState();
    vi.stubEnv('HOWL_TTS_URL', 'http://127.0.0.1:8765');
    vi.stubEnv('HOWL_TTS_ENABLED', '1');
    vi.stubEnv('HOWL_TTS_PROVIDER', 'local');
    const fetchMock = vi.fn(async () => {
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'audio/wav' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: { cookie },
    });
    expect(detail.json()).toMatchObject({ voiceTts: true });
    const seq = await appendSpeech(registry, gameId, '路由合成测试');

    const post = () =>
      app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/voice/synthesize`,
        headers: { cookie },
        payload: { seq },
      });
    const first = await post();
    expect(first.statusCode).toBe(200);
    expect(first.headers['content-type']).toContain('audio/wav');
    expect(first.body.length).toBeGreaterThan(0);
    expect((await post()).statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sidecar 超时/离线统一 503，缺 seq / 未知 seq 为 400 / 404', async () => {
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useSpeechState();
    vi.stubEnv('HOWL_TTS_URL', 'http://127.0.0.1:8765');
    vi.stubEnv('HOWL_TTS_PROVIDER', 'local');
    const timeoutSeq = await appendSpeech(registry, gameId, '超时测试');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      }),
    );
    const timeout = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice/synthesize`,
      headers: { cookie },
      payload: { seq: timeoutSeq },
    });
    expect(timeout.statusCode).toBe(503);
    expect(timeout.json()).toMatchObject({ error: 'TTS_TIMEOUT' });

    const offlineSeq = await appendSpeech(registry, gameId, '离线测试');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const offline = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice/synthesize`,
      headers: { cookie },
      payload: { seq: offlineSeq },
    });
    expect(offline.statusCode).toBe(503);
    expect(offline.json()).toMatchObject({ error: 'TTS_UNAVAILABLE' });

    const noSeq = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice/synthesize`,
      headers: { cookie },
      payload: {},
    });
    expect(noSeq.statusCode).toBe(400);
    const missing = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice/synthesize`,
      headers: { cookie },
      payload: { seq: 999 },
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('RFC-030 · cloud Seed TTS route', () => {
  it('云端配置下默认走 Seed TTS 3.0：200 audio/mpeg，缓存命中，不请求本地 sidecar', async () => {
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useSpeechState();
    vi.stubEnv('VOLC_TTS_API_KEY', 'route-test-key');
    vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
    vi.stubEnv('VOLC_TTS_VOICE_ID', 'S_TEST_VOICE');
    vi.stubEnv('HOWL_TTS_URL', 'http://127.0.0.1:8765');
    vi.stubEnv('HOWL_TTS_ENABLED', '1');
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url: String(input), body });
      const lines = [
        JSON.stringify({ event: 'ready', session_id: 's' }),
        JSON.stringify({ event: 'audio', audio: Buffer.from([1, 2, 3]).toString('base64') }),
        JSON.stringify({ event: 'final', is_final: true }),
      ].join('\n');
      return new Response(`${lines}\n`, { headers: { 'content-type': 'text/plain' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: { cookie },
    });
    expect(detail.json()).toMatchObject({ voiceTts: true });
    const seq = await appendSpeech(registry, gameId, '云端路由测试');
    const post = () =>
      app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/voice/synthesize`,
        headers: { cookie },
        payload: { seq },
      });
    const first = await post();
    expect(first.statusCode).toBe(200);
    expect(first.headers['content-type']).toContain('audio/mpeg');
    expect([...first.rawPayload]).toEqual([1, 2, 3]);
    expect(first.headers['cache-control']).toBe('no-store');
    expect((await post()).statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    const voiceId = voiceIdForSeatInGame(realVoicePack, state, 2, SEED_TTS_MAPPED_VOICE_IDS);
    expect(voiceId).toBeDefined();
    const mappedSeedVoiceId = resolveSeedTtsVoiceId(voiceId ?? '', {
      VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
    });
    expect(mappedSeedVoiceId).toBe(
      TEST_SEED_VOICE_MAP[voiceId as keyof typeof TEST_SEED_VOICE_MAP],
    );
    expect(calls[0]?.url).toBe(
      `https://voice.cn-beijing.volces.com/api/v3/text-to-speech/${mappedSeedVoiceId}/streaming`,
    );
    expect(calls[0]?.body).toMatchObject({
      text: '云端路由测试',
      model_id: 'doubao-seed-tts-3.0',
      enable_subtitle: false,
    });
  });

  it('云端超时统一 503 TTS_TIMEOUT，不泄露 key', async () => {
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useSpeechState();
    vi.stubEnv('VOLC_TTS_API_KEY', 'route-test-key');
    vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
    vi.stubEnv('VOLC_TTS_VOICE_ID', 'S_TEST_VOICE');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      }),
    );
    const seq = await appendSpeech(registry, gameId, '云端超时测试');
    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice/synthesize`,
      headers: { cookie },
      payload: { seq },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: 'TTS_TIMEOUT' });
    expect(response.body).not.toContain('route-test-key');
  });

  it('CR-027 · VOLC_TTS_VOICE_IDS 缺省/格式错/重复 → 503 TTS_UNAVAILABLE、不发 fetch、voiceTts=false', async () => {
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useSpeechState();
    const ids = TEST_VOLC_TTS_VOICE_IDS.split(',');
    const invalidValues = ['', 'S_TEST_ONLY,S_TEST_ONLY2', [...ids.slice(0, 9), ids[0]].join(',')];
    const fetchMock = vi.fn(async () => new Response());
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VOLC_TTS_API_KEY', 'route-test-key');
    vi.stubEnv('VOLC_TTS_VOICE_ID', 'S_TEST_FALLBACK');
    vi.stubEnv('VOLC_TTS_VOICE_IDS', invalidValues[0] ?? '');
    const detail = await app.inject({
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: { cookie },
    });
    expect(detail.json()).toMatchObject({ voiceTts: false });

    const seq = await appendSpeech(registry, gameId, '云端声线配置异常测试');
    for (const value of invalidValues) {
      vi.stubEnv('VOLC_TTS_VOICE_IDS', value);
      const response = await app.inject({
        method: 'POST',
        url: `/api/games/${gameId}/voice/synthesize`,
        headers: { cookie },
        payload: { seq },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ error: 'TTS_UNAVAILABLE' });
      expect(response.body).not.toContain('S_TEST_FALLBACK');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
