import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { scriptedAgent } from '@server/ai/agent';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { voiceDirection } from '@server/voice/direction';
import { voiceSynthesisRequest } from '@server/voice/request';
import { SEED_TTS_MAPPED_VOICE_IDS, resolveSeedTtsVoiceId } from '@server/voice/volc-tts';
import {
  VOICE_PACK_IDS,
  loadVoicePack,
  voiceAssignmentsForGame,
  type VoicePack,
} from '@server/voice/voice-pack';
import type { EventEnvelope } from '@shared/events';

import { VOICE_PACK_DIR, copyVoicePack, readManifest, voiceGameState } from '../helpers/voice-pack';
import { TEST_SEED_VOICE_MAP, TEST_VOLC_TTS_VOICE_IDS } from '../helpers/voice-seed-env';

function realPack(): VoicePack {
  const loaded = loadVoicePack(VOICE_PACK_DIR);
  if (!loaded.ok) throw new Error(`real voice pack invalid: ${loaded.reason}`);
  return loaded.pack;
}

async function harness() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const registry = new GameRegistry(store);
  const channels = new ChannelRegistry(bus);
  const loop = new GameLoop({ registry, channels, makeDecider: () => scriptedAgent });
  const app = buildApp({ store, bus, channels, loop });
  await app.ready();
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
  expect(created.statusCode).toBe(201);
  return { gameId: created.json<{ gameId: string }>().gameId, cookie: cookieOf(created) };
}

function useVoiceState(gameId: string) {
  const state = voiceGameState(gameId);
  vi.spyOn(GameRegistry.prototype, 'stateOf').mockReturnValue(state);
  return state;
}

async function appendVoiceEvent(
  registry: GameRegistry,
  gameId: string,
  type: string,
  payload: unknown,
  visibleTo = 'public',
): Promise<number> {
  const record = await registry.getGame(gameId);
  if (record === undefined) throw new Error('game missing');
  const seq = record.events.reduce((max, event) => Math.max(max, event.seq), 0) + 1;
  const event = { gameId, seq, ts: seq, type, visibleTo, payload } as EventEnvelope;
  await registry.appendEvents(record, [event]);
  return seq;
}

function appendSpeech(registry: GameRegistry, gameId: string, seat: number, text: string) {
  return appendVoiceEvent(registry, gameId, 'SPEECH', { seat, text });
}

interface CapturedCall {
  url: string;
  body: Record<string, unknown>;
}

function mockSidecar(status = 200): CapturedCall[] {
  const calls: CapturedCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(new Uint8Array([82, 73, 70, 70]), {
        status,
        headers: { 'content-type': status === 200 ? 'audio/wav' : 'text/plain' },
      });
    }),
  );
  return calls;
}

function enableTts(): void {
  vi.stubEnv('HOWL_TTS_URL', 'http://127.0.0.1:8765');
  vi.stubEnv('HOWL_TTS_ENABLED', '1');
  // RFC-030：这些是本地 developer fallback 回归，显式选 local 避免环境里的云端 key 抢路由。
  vi.stubEnv('HOWL_TTS_PROVIDER', 'local');
}

async function synthesize(
  app: Awaited<ReturnType<typeof buildApp>>,
  gameId: string,
  cookie: string,
  seq: number,
) {
  return app.inject({
    method: 'POST',
    url: `/api/games/${gameId}/voice/synthesize`,
    headers: { cookie },
    payload: { seq },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const pack = realPack();

describe('RFC-029 AC7 · 合成路由把每局抽到的 vpack 接到 sidecar', () => {
  it('POST {seq} → 200 audio/wav；body 严格 {text,voiceId,instruction}；voiceId=该席位抽样值，instruction 与 A 阶段逐字一致', async () => {
    enableTts();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const calls = mockSidecar();
    const seq = await appendSpeech(registry, gameId, 2, '这是 2 号的一句测试发言。');

    const response = await synthesize(app, gameId, cookie, seq);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('audio/wav');
    // 响应不带任何声线 id 头/字段。
    expect(Object.keys(response.headers).some((name) => name.includes('voice'))).toBe(false);
    expect(response.body).not.toContain('vpack-');

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) return;
    expect(call.url).toBe('http://127.0.0.1:8765/synthesize');
    expect(Object.keys(call.body).sort()).toEqual(['instruction', 'text', 'voiceId']);
    expect(call.body.text).toBe('这是 2 号的一句测试发言。');
    const expectedId = voiceAssignmentsForGame(pack, state).find(
      (item) => item.seat === 2,
    )?.voiceId;
    expect(call.body.voiceId).toBe(expectedId);
    expect(String(call.body.voiceId)).toMatch(/^vpack-(0[1-9]|1[0-9]|20)$/);
    expect(call.body.instruction).toBe(
      voiceDirection({ personaId: 'careful', phase: 'DAY_SPEECH' }),
    );
  });

  it('同局 8 个 AI 的 voiceId 互不相同且都是 vpack；同席多句 / 跨阶段保持同一个 id', async () => {
    enableTts();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const calls = mockSidecar();

    const seqsBySeat: Array<{ seat: number; seq: number }> = [];
    for (let seat = 2; seat <= 9; seat += 1) {
      const seq = await appendSpeech(registry, gameId, seat, `座位 ${seat} 的白天发言`);
      seqsBySeat.push({ seat, seq });
    }
    // 让 2 号在另一个阶段再说一句（phase + claim 都不影响声线抽样）。
    const phaseSeq = await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'DAY_SPEECH',
      to: 'DAY_LAST_WORDS',
    });
    expect(phaseSeq).toBeGreaterThan(0);
    const secondSeq = await appendSpeech(registry, gameId, 2, '2 号的遗言。');

    for (const item of seqsBySeat) {
      const response = await synthesize(app, gameId, cookie, item.seq);
      expect(response.statusCode).toBe(200);
    }
    const last = await synthesize(app, gameId, cookie, secondSeq);
    expect(last.statusCode).toBe(200);
    expect(calls).toHaveLength(9);

    const voiceIds = calls.map((call) => String(call.body.voiceId));
    for (const id of voiceIds) expect(id).toMatch(/^vpack-/);
    expect(voiceIds.some((id) => id.startsWith('voice-'))).toBe(false);
    expect(new Set(voiceIds.slice(0, 8)).size).toBe(8);
    expect(calls[8]?.body.voiceId).toBe(calls[0]?.body.voiceId);
    expect(calls[8]?.body.instruction).toBe(
      voiceDirection({ personaId: 'careful', phase: 'DAY_LAST_WORDS' }),
    );

    const expected = new Set(
      voiceAssignmentsForGame(pack, state).map((item) => item.voiceId as string),
    );
    for (const id of voiceIds.slice(0, 8)) expect(expected.has(id)).toBe(true);
    for (const id of voiceIds.slice(0, 8))
      expect(VOICE_PACK_IDS as readonly string[]).toContain(id);
  });

  it('原 403 / 404 / 400 校验保持，且都不向 sidecar 发请求', async () => {
    enableTts();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useVoiceState(gameId);
    const calls = mockSidecar();

    const playerSpeech = await appendSpeech(registry, gameId, 1, '玩家自己的发言');
    const unknown = await synthesize(app, gameId, cookie, 999);
    expect(unknown.statusCode).toBe(404);
    const own = await synthesize(app, gameId, cookie, playerSpeech);
    expect(own.statusCode).toBe(400);

    const hidden = await appendVoiceEvent(
      registry,
      gameId,
      'SPEECH',
      { seat: 2, text: '只有预言家能听到的发言' },
      'seer',
    );
    const forbidden = await synthesize(app, gameId, cookie, hidden);
    expect(forbidden.statusCode).toBe(403);

    const voteEvent = await appendVoiceEvent(registry, gameId, 'VOTE_REVEALED', { votes: [] });
    const notSpeech = await synthesize(app, gameId, cookie, voteEvent);
    expect(notSpeech.statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('RFC-029 AC8 · 与旧 12 条人格声线共存', () => {
  it('无包上下文 voiceSynthesisRequest 仍返回 voice-<persona>；传第 4 参数只改 voiceId', async () => {
    const state = voiceGameState('game-no-context');
    const events = [
      {
        gameId: 'game-no-context',
        seq: 1,
        ts: 1,
        type: 'SPEECH',
        visibleTo: 'public',
        payload: { seat: 2, text: '没有包的老调用' },
      } as EventEnvelope,
    ];
    const old = voiceSynthesisRequest({ playerSeat: 1, events }, state, 1);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    expect(old.request.voiceId).toBe('voice-careful');
    const withPack = voiceSynthesisRequest({ playerSeat: 1, events }, state, 1, 'vpack-07');
    expect(withPack.ok).toBe(true);
    if (!withPack.ok) return;
    expect(withPack.request).toEqual({ ...old.request, voiceId: 'vpack-07' });
  });

  it('启动时坏包：buildApp 仍能启动并整实例统一走 voice-<persona>，只记一条无路径/转写日志', async () => {
    const copy = copyVoicePack();
    writeFileSync(join(copy.dir, 'manifest.json'), '{ broken manifest');
    vi.stubEnv('HOWL_VOICE_PACK_DIR', copy.dir);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    enableTts();

    const { app, registry } = await harness();
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      const { gameId, cookie } = await createGame(app);
      useVoiceState(gameId);
      const calls = mockSidecar();
      const seq = await appendSpeech(registry, gameId, 2, '坏包时仍然能合成');
      const response = await synthesize(app, gameId, cookie, seq);
      expect(response.statusCode).toBe(200);
      expect(calls[0]?.body.voiceId).toBe('voice-careful');
      expect(String(calls[0]?.body.voiceId)).not.toMatch(/^vpack-/);

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = errorSpy.mock.calls.map((args) => args.join(' ')).join('\n');
      expect(logged).not.toContain(copy.dir);
      for (const entry of readManifest().entries) {
        expect(logged).not.toContain(entry.transcript);
      }
    } finally {
      copy.cleanup();
    }
  });

  it('包只在 buildApp 时加载一次：构建后删掉磁盘上的 manifest，已构建实例仍用内存中的 vpack', async () => {
    const copy = copyVoicePack();
    vi.stubEnv('HOWL_VOICE_PACK_DIR', copy.dir);
    enableTts();
    const { app, registry } = await harness();
    try {
      const { gameId, cookie } = await createGame(app);
      const state = useVoiceState(gameId);
      const expected = voiceAssignmentsForGame(pack, state).find(
        (item) => item.seat === 2,
      )?.voiceId;
      const calls = mockSidecar();
      rmSync(join(copy.dir, 'manifest.json'), { force: true });
      rmSync(join(copy.dir, 'wav'), { recursive: true, force: true });
      const seq = await appendSpeech(registry, gameId, 2, '加载后不再重读磁盘');
      const response = await synthesize(app, gameId, cookie, seq);
      expect(response.statusCode).toBe(200);
      expect(calls[0]?.body.voiceId).toBe(expected);
    } finally {
      copy.cleanup();
    }
  });

  it('启动时坏包不会 500 也不会阻塞对局创建', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'howl-voice-pack-bad-'));
    vi.stubEnv('HOWL_VOICE_PACK_DIR', dir);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { app } = await harness();
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      const { gameId } = await createGame(app);
      expect(gameId).toBeTruthy();
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('RFC-029 AC13 · sidecar 缺包文件/500 沿用 503 回退链', () => {
  it('sidecar 404（vpack 文件丢）→ 503 TTS_ERROR；500 → 503；不改 state/events', async () => {
    enableTts();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const seq = await appendSpeech(registry, gameId, 2, 'sidecar 缺参考文件');
    const recordBefore = await registry.getGame(gameId);
    const stateBefore = JSON.stringify(state);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } }),
      ),
    );
    const missing = await synthesize(app, gameId, cookie, seq);
    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toMatchObject({ error: 'TTS_ERROR' });

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('boom', { status: 500, headers: { 'content-type': 'text/plain' } }),
      ),
    );
    const failed = await synthesize(app, gameId, cookie, seq);
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({ error: 'TTS_ERROR' });

    const recordAfter = await registry.getGame(gameId);
    expect(recordAfter?.events).toEqual(recordBefore?.events);
    expect(JSON.stringify(state)).toBe(stateBefore);
  });
});

describe('RFC-030 · 云端 10 条已映射复刻声线的声线池', () => {
  it('默认云端下 8 个 AI 的请求声线是 8 条互异 S_ 声线，全部来自 10 条映射，不落到单声线兜底', async () => {
    const mappedVoiceIds = new Set<string>(SEED_TTS_MAPPED_VOICE_IDS);
    const mappedSeedIds = new Set<string>(Object.values(TEST_SEED_VOICE_MAP));
    let chosenGameId = '';
    for (let index = 0; index < 100 && chosenGameId === ''; index += 1) {
      const candidate = voiceGameState(`game-cloud-route-${index}`);
      if (
        voiceAssignmentsForGame(pack, candidate).some((item) => !mappedVoiceIds.has(item.voiceId))
      )
        chosenGameId = candidate.gameId;
    }
    expect(chosenGameId).not.toBe('');

    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    state.gameId = chosenGameId;
    vi.stubEnv('VOLC_TTS_API_KEY', 'route-test-key');
    vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
    vi.stubEnv('VOLC_TTS_VOICE_ID', 'S_FALLBACK_SINGLE');
    vi.stubEnv('HOWL_TTS_PROVIDER', 'volc');

    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        urls.push(String(input));
        const lines = [
          JSON.stringify({ event: 'audio', audio: Buffer.from([1, 2, 3]).toString('base64') }),
          JSON.stringify({ event: 'final', is_final: true }),
        ].join('\n');
        return new Response(`${lines}\n`, { headers: { 'content-type': 'text/plain' } });
      }),
    );

    const seqs: number[] = [];
    for (let seat = 2; seat <= 9; seat += 1) {
      seqs.push(await appendSpeech(registry, gameId, seat, `座位 ${seat} 的云端映射发言`));
    }
    for (const seq of seqs) {
      const response = await synthesize(app, gameId, cookie, seq);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('audio/mpeg');
    }

    expect(urls).toHaveLength(8);
    const seedIds = urls.map((url) => {
      const matched = /\/text-to-speech\/([^/]+)\/streaming$/.exec(url)?.[1];
      return decodeURIComponent(matched ?? '');
    });
    expect(new Set(seedIds).size).toBe(8);
    for (const seedId of seedIds) {
      expect(seedId).toMatch(/^S_TEST_/);
      expect(mappedSeedIds.has(seedId)).toBe(true);
    }
    expect(seedIds).not.toContain('S_FALLBACK_SINGLE');

    const expectedSeedIds = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS).map(
      (item) => {
        const seedId = resolveSeedTtsVoiceId(item.voiceId, {
          VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
        });
        if (seedId === undefined) throw new Error(`voice ${item.voiceId} 没有映射`);
        return seedId;
      },
    );
    expect(new Set(seedIds)).toEqual(new Set(expectedSeedIds));
    // 这个 gameId 的 20 条池抽样会抽到未映射的 vpack；实际请求却只用 10 条池，证明路由已收窄。
    expect(
      voiceAssignmentsForGame(pack, state).some((item) => !mappedVoiceIds.has(item.voiceId)),
    ).toBe(true);
  });
});
