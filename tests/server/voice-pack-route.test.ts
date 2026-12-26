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
import { SEED_TTS_MAPPED_VOICE_IDS } from '@server/voice/volc-tts';
import { loadVoicePack, voiceAssignmentsForGame, type VoicePack } from '@server/voice/voice-pack';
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

function enableCloud(): void {
  vi.stubEnv('VOLC_TTS_API_KEY', 'route-test-key');
  vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
}

function seedIdFromUrl(url: string): string {
  const matched = /\/text-to-speech\/([^/]+)\/streaming$/.exec(url)?.[1];
  return decodeURIComponent(matched ?? '');
}

function mockCloud(): CapturedCall[] {
  const calls: CapturedCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      const lines = [
        JSON.stringify({ event: 'audio', audio: Buffer.from([82, 73, 70, 70]).toString('base64') }),
        JSON.stringify({ event: 'final', is_final: true }),
      ].join('\n');
      return new Response(`${lines}\n`, { headers: { 'content-type': 'text/plain' } });
    }),
  );
  return calls;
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

describe('RFC-029 AC7 / RFC-030 · 合成路由把每局抽到的 vpack 映射成云端声线', () => {
  it('POST {seq} → 200 audio/mpeg；请求声线=该席位抽样映射；instruction 与人格语境一致', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const calls = mockCloud();
    const seq = await appendSpeech(registry, gameId, 2, '这是 2 号的一句测试发言。');

    const response = await synthesize(app, gameId, cookie, seq);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('audio/mpeg');
    // 响应不带任何声线 id 头/字段。
    expect(Object.keys(response.headers).some((name) => name.includes('voice'))).toBe(false);
    expect(response.body).not.toContain('vpack-');
    expect(response.body).not.toContain('S_TEST_');

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) return;
    const expectedVoiceId = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS).find(
      (item) => item.seat === 2,
    )?.voiceId;
    if (expectedVoiceId === undefined) throw new Error('座位 2 没有声线');
    expect(seedIdFromUrl(call.url)).toBe(
      TEST_SEED_VOICE_MAP[expectedVoiceId as keyof typeof TEST_SEED_VOICE_MAP],
    );
    expect(call.body.text).toBe('这是 2 号的一句测试发言。');
    expect(call.body.model_id).toBe('doubao-seed-tts-3.0');
    expect(call.body.voice_settings).toEqual({
      instructions: [voiceDirection({ personaId: 'careful', phase: 'DAY_SPEECH' })],
    });
  });

  it('同局 8 个 AI 是 8 条互异 S_TEST_；同席多句 / 跨阶段保持同一个 vpack → S_', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const calls = mockCloud();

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

    const seedIds = calls.map((call) => seedIdFromUrl(call.url));
    expect(new Set(seedIds.slice(0, 8)).size).toBe(8);
    for (const seedId of seedIds) {
      expect(seedId).toMatch(/^S_TEST_/);
      expect(Object.values(TEST_SEED_VOICE_MAP)).toContain(seedId);
    }
    expect(seedIds[8]).toBe(seedIds[0]);
    expect(calls[8]?.body.voice_settings).toEqual({
      instructions: [voiceDirection({ personaId: 'careful', phase: 'DAY_LAST_WORDS' })],
    });

    const expectedSeedIds = new Set(
      voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS).map(
        (item) => TEST_SEED_VOICE_MAP[item.voiceId as keyof typeof TEST_SEED_VOICE_MAP],
      ),
    );
    expect(new Set(seedIds.slice(0, 8))).toEqual(expectedSeedIds);
  });

  it('原 403 / 404 / 400 校验保持，且都不向云端发请求', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useVoiceState(gameId);
    const calls = mockCloud();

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

describe('RFC-029 AC4 / CR-028 · 声线包不可用时云端 TTS fail-safe', () => {
  it('启动时坏包：buildApp 仍能启动，整实例 voiceTts=false、合成 503 且不发 fetch，只记一条无路径/转写日志', async () => {
    const copy = copyVoicePack();
    writeFileSync(join(copy.dir, 'manifest.json'), '{ broken manifest');
    vi.stubEnv('HOWL_VOICE_PACK_DIR', copy.dir);
    enableCloud();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { app, registry } = await harness();
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      const { gameId, cookie } = await createGame(app);
      useVoiceState(gameId);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const detail = await app.inject({
        method: 'GET',
        url: `/api/games/${gameId}`,
        headers: { cookie },
      });
      expect(detail.json()).toMatchObject({ voiceTts: false });
      const seq = await appendSpeech(registry, gameId, 2, '坏包时不再合成');
      const response = await synthesize(app, gameId, cookie, seq);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ error: 'TTS_UNAVAILABLE' });
      expect(fetchMock).not.toHaveBeenCalled();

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
    enableCloud();
    const { app, registry } = await harness();
    try {
      const { gameId, cookie } = await createGame(app);
      const state = useVoiceState(gameId);
      const expectedVoiceId = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS).find(
        (item) => item.seat === 2,
      )?.voiceId;
      if (expectedVoiceId === undefined) throw new Error('座位 2 没有声线');
      const calls = mockCloud();
      rmSync(join(copy.dir, 'manifest.json'), { force: true });
      rmSync(join(copy.dir, 'wav'), { recursive: true, force: true });
      const seq = await appendSpeech(registry, gameId, 2, '加载后不再重读磁盘');
      const response = await synthesize(app, gameId, cookie, seq);
      expect(response.statusCode).toBe(200);
      expect(seedIdFromUrl(calls[0]?.url ?? '')).toBe(
        TEST_SEED_VOICE_MAP[expectedVoiceId as keyof typeof TEST_SEED_VOICE_MAP],
      );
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

describe('RFC-030 · 云端失败路径沿用 503 回退链', () => {
  it('云端 500 → 503 TTS_ERROR；不改 state/events', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    const state = useVoiceState(gameId);
    const seq = await appendSpeech(registry, gameId, 2, '云端失败路径');
    const recordBefore = await registry.getGame(gameId);
    const stateBefore = JSON.stringify(state);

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

describe('CR-032 · 阻止代发或存疑原句直接请求角色音频，保留真实同文与权限', () => {
  const phrase = '我先过。';

  it('SPEECH / SHERIFF_SPEECH / LAST_WORDS 的系统代发与存疑原句直接请求均返回 400 且零云端调用', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useVoiceState(gameId);
    const calls = mockCloud();

    // 1. 竞选发言：2 号真实同文、3 号系统代发、4 号显式存疑、5 号主动跳过
    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'NIGHT_WOLF_CHAT',
      to: 'DAY_SHERIFF_SPEECH',
    });
    const sheriffReal = await appendVoiceEvent(registry, gameId, 'SHERIFF_SPEECH', {
      seat: 2,
      text: phrase,
      speechSource: 'speaker',
    });
    const sheriffSystem = await appendVoiceEvent(registry, gameId, 'SHERIFF_SPEECH', {
      seat: 3,
      text: phrase,
      speechSource: 'system',
    });
    const sheriffUncertain = await appendVoiceEvent(registry, gameId, 'SHERIFF_SPEECH', {
      seat: 4,
      text: phrase,
      speechSource: 'uncertain',
    });
    const sheriffSkipped = await appendVoiceEvent(registry, gameId, 'SHERIFF_SPEECH_SKIPPED', {
      seat: 5,
    });

    // 2. 白天发言：2 号旧式同文带伪系统标签（无 DEGRADED → 仍为真实发言）、2 号旧式降级、6 号旧式冲突存疑
    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'DAY_SHERIFF_SPEECH',
      to: 'DAY_SPEECH',
    });
    const dayFakeTagReal = await appendVoiceEvent(registry, gameId, 'SPEECH', {
      seat: 2,
      text: `【系统代发】${phrase}`,
    });
    const dayLegacySystem = await appendVoiceEvent(registry, gameId, 'SPEECH', {
      seat: 3,
      text: phrase,
    });
    await appendVoiceEvent(registry, gameId, 'DEGRADED', {
      seat: 3,
      phase: 'DAY_SPEECH',
      fallbackText: phrase,
    });
    const dayLegacyUncertain = await appendVoiceEvent(registry, gameId, 'SPEECH', {
      seat: 6,
      text: phrase,
    });
    await appendVoiceEvent(registry, gameId, 'DEGRADED', {
      seat: 6,
      phase: 'DAY_SPEECH',
      fallbackText: '不匹配短句',
    });

    // 3. 放逐遗言转夜后补位：2 号旧式遗言 → NIGHT_STARTED → PHASE_CHANGED → DEGRADED
    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'DAY_SPEECH',
      to: 'DAY_LAST_WORDS',
    });
    const exileLegacySystem = await appendVoiceEvent(registry, gameId, 'LAST_WORDS', {
      seat: 2,
      text: phrase,
    });
    await appendVoiceEvent(registry, gameId, 'NIGHT_STARTED', {});
    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'DAY_LAST_WORDS',
      to: 'NIGHT_WOLF_CHAT',
    });
    await appendVoiceEvent(registry, gameId, 'DEGRADED', {
      seat: 2,
      phase: 'DAY_LAST_WORDS',
      fallbackText: phrase,
    });

    // 4. 不可见事件即使标为 system / uncertain 也必须先被 403 拦下，不泄露来源
    const hiddenSystem = await appendVoiceEvent(
      registry,
      gameId,
      'SPEECH',
      { seat: 2, text: phrase, speechSource: 'system' },
      'seer',
    );
    const hiddenUncertain = await appendVoiceEvent(
      registry,
      gameId,
      'SPEECH',
      { seat: 2, text: phrase, speechSource: 'uncertain' },
      'seer',
    );

    for (const blocked of [
      sheriffSystem,
      sheriffUncertain,
      sheriffSkipped,
      dayLegacySystem,
      dayLegacyUncertain,
      exileLegacySystem,
    ]) {
      const res = await synthesize(app, gameId, cookie, blocked);
      expect(res.statusCode, `seq=${blocked}`).toBe(400);
      expect(res.json()).toMatchObject({ error: 'VOICE_NOT_AVAILABLE' });
    }
    for (const forbidden of [hiddenSystem, hiddenUncertain]) {
      const res = await synthesize(app, gameId, cookie, forbidden);
      expect(res.statusCode, `hidden seq=${forbidden}`).toBe(403);
    }
    expect(calls).toHaveLength(0);

    // 同席真实同文与带伪标签的真实发言照常合成，且互不污染
    const firstOk = await synthesize(app, gameId, cookie, sheriffReal);
    expect(firstOk.statusCode).toBe(200);
    expect(firstOk.headers['content-type']).toContain('audio/mpeg');
    const secondOk = await synthesize(app, gameId, cookie, dayFakeTagReal);
    expect(secondOk.statusCode).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.body.text)).toEqual([phrase, `【系统代发】${phrase}`]);
  });

  it('跨轮同席同文：明确原话被冲突 DEGRADED 错指时仍可合成，只拦截已核实代发的那一轮', async () => {
    enableCloud();
    const { app, registry } = await harness();
    const { gameId, cookie } = await createGame(app);
    useVoiceState(gameId);
    const calls = mockCloud();

    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'NIGHT_WOLF_CHAT',
      to: 'DAY_SPEECH',
    });
    const round1Real = await appendVoiceEvent(registry, gameId, 'SPEECH', {
      seat: 2,
      text: phrase,
      speechSource: 'speaker',
    });
    // 冲突引用指向已标记 speaker 的原话，不得改写其归属
    await appendVoiceEvent(registry, gameId, 'DEGRADED', {
      seat: 2,
      phase: 'DAY_SPEECH',
      speechSeq: round1Real,
      fallbackText: phrase,
    });
    await appendVoiceEvent(registry, gameId, 'NIGHT_STARTED', {});
    await appendVoiceEvent(registry, gameId, 'DAY_STARTED', { day: 2, diedLastNight: [] });
    await appendVoiceEvent(registry, gameId, 'PHASE_CHANGED', {
      from: 'DAY_SPEECH',
      to: 'DAY_SPEECH',
    });
    const round2System = await appendVoiceEvent(registry, gameId, 'SPEECH', {
      seat: 2,
      text: phrase,
      speechSource: 'system',
    });
    await appendVoiceEvent(registry, gameId, 'DEGRADED', {
      seat: 2,
      phase: 'DAY_SPEECH',
      speechSeq: round2System,
      fallbackText: phrase,
    });

    expect((await synthesize(app, gameId, cookie, round2System)).statusCode).toBe(400);
    expect(calls).toHaveLength(0);
    expect((await synthesize(app, gameId, cookie, round1Real)).statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.text).toBe(phrase);
  });
});
