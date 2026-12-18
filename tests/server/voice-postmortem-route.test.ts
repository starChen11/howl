import { afterEach, describe, expect, it, vi } from 'vitest';

import { POSTMORTEM_VOICE_MAX_CHARS } from '@shared/postmortem';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { voiceDirection } from '@server/voice/direction';
import { SEED_TTS_MAPPED_VOICE_IDS, type SeedTtsMappedVoiceId } from '@server/voice/volc-tts';
import { voiceAssignmentsForGame } from '@server/voice/voice-pack';
import { TEST_SEED_VOICE_MAP } from '../helpers/voice-seed-env';

import {
  AUDIO_BYTES,
  FALLBACK_SINGLE,
  TEST_KEY,
  cookieOf,
  createGame,
  enableCloud,
  finishGame,
  harness,
  postVoice,
  realPack,
  seedIdFromUrl,
  snapshotSeatView,
  stubCloudFetch,
  type CapturedCall,
} from '../helpers/voice-postmortem-route';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('RFC-031 · 赛后语音端点契约', () => {
  it('AC1/7/8 · 云端 200 audio/mpeg + no-store、严格 body、POSTMORTEM instruction、缓存命中、不改记录', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { state, snapshot } = await finishGame(store, gameId);
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);
    const before = await store.get<GameRecord>(`game:${gameId}`);

    const response = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '  你为什么投我？  ',
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('audio/mpeg');
    expect(response.headers['cache-control']).toBe('no-store');
    expect([...response.rawPayload]).toEqual([...AUDIO_BYTES]);
    expect(response.headers['x-voice-id']).toBeUndefined();
    expect(response.body).not.toContain(TEST_KEY);
    expect(response.body).not.toContain('vpack-');
    expect(response.body).not.toContain('S_');

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    expect(call.headers.get('x-api-key')).toBe(TEST_KEY);
    expect(String(call.body['text'])).toBe('你为什么投我？');
    expect(call.body['voice_settings']).toEqual({
      instructions: [voiceDirection({ personaId: 'careful', phase: 'POSTMORTEM' })],
    });
    const instruction = String(
      (call.body['voice_settings'] as { instructions?: string[] } | undefined)?.instructions?.[0],
    );
    expect(instruction).toContain('放松自然');
    expect(instruction).toContain('谨慎观察');
    expect(instruction).toContain('语气冷静');

    const expectedAssignments = voiceAssignmentsForGame(
      realPack,
      snapshotSeatView(gameId, snapshot, 1),
      SEED_TTS_MAPPED_VOICE_IDS,
    );
    const expectedSeat2 = expectedAssignments.find((item) => item.seat === 2)?.voiceId;
    if (expectedSeat2 === undefined) throw new Error('座位 2 没有声线');
    expect(seedIdFromUrl(call.url)).toBe(
      TEST_SEED_VOICE_MAP[expectedSeat2 as SeedTtsMappedVoiceId],
    );
    expect(seedIdFromUrl(call.url)).not.toBe(FALLBACK_SINGLE);
    expect(expectedAssignments.map((item) => item.seat)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(new Set(expectedAssignments.map((item) => item.voiceId)).size).toBe(8);
    expect(voiceAssignmentsForGame(realPack, state, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(
      expectedAssignments,
    );

    // 同 seat 同 text 第二次命中同一个 ttsCache，不再 fetch。
    const cached = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '  你为什么投我？  ',
    });
    expect(cached.statusCode).toBe(200);
    expect(calls).toHaveLength(1);

    // 换 text 重新合成。
    const changed = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '这是另一句赛后台词',
    });
    expect(changed.statusCode).toBe(200);
    expect(calls).toHaveLength(2);

    // 读接口不写回：events / snapshot / 其余记录深度相等。
    expect(await store.get<GameRecord>(`game:${gameId}`)).toEqual(before);
  });

  it('AC5 · 同局同席 8 抽 8 与游戏内 voiceAssignmentsForGame 一致，全部是 10 条映射里的互异 S_', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { state, snapshot } = await finishGame(store, gameId);
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    for (let seat = 2; seat <= 9; seat += 1) {
      const response = await postVoice(app, gameId, cookie, {
        seat,
        text: `座位 ${seat} 的赛后语音`,
      });
      expect(response.statusCode).toBe(200);
    }
    expect(calls).toHaveLength(8);
    const seedIds = calls.map((call) => seedIdFromUrl(call.url));
    expect(new Set(seedIds).size).toBe(8);
    const mapped = new Set<string>(Object.values(TEST_SEED_VOICE_MAP));
    for (const seedId of seedIds) {
      expect(seedId).toMatch(/^S_/);
      expect(mapped.has(seedId)).toBe(true);
    }
    expect(seedIds).not.toContain(FALLBACK_SINGLE);

    const fromSnapshot = voiceAssignmentsForGame(
      realPack,
      snapshotSeatView(gameId, snapshot, 1),
      SEED_TTS_MAPPED_VOICE_IDS,
    );
    const fromState = voiceAssignmentsForGame(realPack, state, SEED_TTS_MAPPED_VOICE_IDS);
    expect(fromSnapshot).toEqual(fromState);
    for (const assignment of fromState) {
      const index = calls.findIndex((call) => {
        // 每个席位各请求一句，sequentially；用 body.text 里的座位找回对应 URL。
        return String(call.body['text']).startsWith(`座位 ${assignment.seat} `);
      });
      expect(index).toBeGreaterThanOrEqual(0);
      const call = calls[index];
      if (call === undefined) throw new Error('缺少请求');
      expect(seedIdFromUrl(call.url)).toBe(
        TEST_SEED_VOICE_MAP[assignment.voiceId as SeedTtsMappedVoiceId],
      );
    }

    // 同席不同台词仍用同一个 S_（同局同席固定）。
    const repeat = await postVoice(app, gameId, cookie, { seat: 5, text: '换一句但是同一个人' });
    expect(repeat.statusCode).toBe(200);
    const repeated = calls.at(-1);
    if (repeated === undefined) throw new Error('缺少重复请求');
    const seat5 = fromState.find((item) => item.seat === 5);
    if (seat5 === undefined) throw new Error('座位 5 没有声线');
    expect(seedIdFromUrl(repeated.url)).toBe(
      TEST_SEED_VOICE_MAP[seat5.voiceId as SeedTtsMappedVoiceId],
    );
  });

  it('AC6 · events 已释放、只剩 snapshot 仍可合成；不调用 stateOf', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { snapshot, state } = await finishGame(store, gameId, { releaseEvents: true });
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    const stateOf = vi.spyOn(GameRegistry.prototype, 'stateOf');
    const response = await postVoice(app, gameId, cookie, { seat: 3, text: '已释放局也要有声' });

    expect(response.statusCode).toBe(200);
    expect(stateOf).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    const fromSnapshot = voiceAssignmentsForGame(
      realPack,
      snapshotSeatView(gameId, snapshot, 1),
      SEED_TTS_MAPPED_VOICE_IDS,
    );
    const seat3 = fromSnapshot.find((item) => item.seat === 3);
    if (seat3 === undefined) throw new Error('座位 3 没有声线');
    expect(seedIdFromUrl(calls[0]?.url ?? '')).toBe(
      TEST_SEED_VOICE_MAP[seat3.voiceId as SeedTtsMappedVoiceId],
    );
    expect(voiceAssignmentsForGame(realPack, state, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(
      fromSnapshot,
    );
    const after = await store.get<GameRecord>(`game:${gameId}`);
    expect(after?.events).toEqual([]);
    expect(after?.snapshot).toEqual(snapshot);
  });

  it('AC6 · snapshot 没有 playerSeat 时用 record.playerSeat，映射仍与游戏内一致，玩家座仍 400', async () => {
    const { app, store } = await harness();
    const playerSeat = 5;
    const { gameId, cookie } = await createGame(app, playerSeat);
    const { snapshot, state } = await finishGame(store, gameId, {
      playerSeat,
      omitSnapshotPlayerSeat: true,
    });
    expect(snapshot.playerSeat).toBeUndefined();
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    const response = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '没有 playerSeat 的快照',
    });
    expect(response.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    const fromSnapshot = voiceAssignmentsForGame(
      realPack,
      snapshotSeatView(gameId, snapshot, playerSeat),
      SEED_TTS_MAPPED_VOICE_IDS,
    );
    const seat2 = fromSnapshot.find((item) => item.seat === 2);
    if (seat2 === undefined) throw new Error('座位 2 没有声线');
    expect(seedIdFromUrl(calls[0]?.url ?? '')).toBe(
      TEST_SEED_VOICE_MAP[seat2.voiceId as SeedTtsMappedVoiceId],
    );
    expect(voiceAssignmentsForGame(realPack, state, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(
      fromSnapshot,
    );

    const player = await postVoice(app, gameId, cookie, { seat: playerSeat, text: '玩家自己' });
    expect(player.statusCode).toBe(400);
    expect(calls).toHaveLength(1);
  });
});

describe('RFC-031 · 拒绝面、鉴权与失败', () => {
  it('AC2 · 非 finished / finished 但无 snapshot 均 409；错会话 / 不存在均 404', async () => {
    const { app, store } = await harness();
    const first = await createGame(app);

    const active = await postVoice(app, first.gameId, first.cookie, { seat: 2, text: '还没结束' });
    expect(active.statusCode).toBe(409);
    expect(active.json<{ error: string }>().error).toBe('NOT_FINISHED');

    const record = await store.get<GameRecord>(`game:${first.gameId}`);
    if (record === undefined) throw new Error('记录丢失');
    await store.set(`game:${first.gameId}`, {
      ...record,
      status: 'finished',
      snapshot: undefined,
    });
    const noSnapshot = await postVoice(app, first.gameId, first.cookie, {
      seat: 2,
      text: '没有快照',
    });
    expect(noSnapshot.statusCode).toBe(409);

    const { gameId, cookie } = await createGame(app);
    await finishGame(store, gameId);
    const other = await app.inject({ method: 'GET', url: '/api/session' });
    const foreign = await postVoice(app, gameId, cookieOf(other), { seat: 2, text: '别人的局' });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json<{ error: string }>().error).toBe('GAME_NOT_FOUND');

    const missing = await postVoice(app, '00000000-0000-0000-0000-000000000000', cookie, {
      seat: 2,
      text: '不存在',
    });
    expect(missing.statusCode).toBe(404);
  });

  it('AC3/4 · 错误 seat、空文本、超长、额外 voiceId 字段都是 400 且不 fetch', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    await finishGame(store, gameId);
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    const invalid: unknown[] = [
      { seat: 1, text: '玩家席位不能合成' },
      { seat: 0, text: '越界' },
      { seat: 99, text: '越界' },
      { seat: 2, text: '   ' },
      { seat: 2, text: '字'.repeat(POSTMORTEM_VOICE_MAX_CHARS + 1) },
      { seat: 2, text: '正常文本', voiceId: 'vpack-01' },
      { seat: 2, text: '正常文本', instruction: '客户端注入演绎' },
    ];
    for (const payload of invalid) {
      const response = await postVoice(app, gameId, cookie, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<{ error: string }>().error).toBe('VALIDATION_FAILED');
    }
    expect(calls).toHaveLength(0);

    const boundary = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '字'.repeat(POSTMORTEM_VOICE_MAX_CHARS),
    });
    expect(boundary.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.body['text']).length).toBe(POSTMORTEM_VOICE_MAX_CHARS);
  });

  it('AC8 · provider 未配置 / 上游失败 / 超时均 503 脱敏，key 不进响应、console、stdout', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    await finishGame(store, gameId);

    // 1) 没有 provider：503 且不发 fetch。
    const unusedFetch = vi.fn();
    vi.stubGlobal('fetch', unusedFetch);
    vi.stubEnv('HOWL_TTS_ENABLED', '0');
    vi.stubEnv('HOWL_TTS_PROVIDER', 'volc');
    vi.stubEnv('VOLC_TTS_API_KEY', TEST_KEY);
    const unavailable = await postVoice(app, gameId, cookie, { seat: 2, text: '没有引擎' });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json<{ error: string }>().error).toBe('TTS_UNAVAILABLE');
    expect(unusedFetch).not.toHaveBeenCalled();

    // 2) 上游 500 回显 key 和秘密：只回脱敏 503。
    enableCloud();
    const consoleSpies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(`upstream echoed ${TEST_KEY} SECRET-UPSTREAM-BODY`, { status: 500 }),
      ),
    );
    const failed = await postVoice(app, gameId, cookie, { seat: 2, text: '上游失败' });
    expect(failed.statusCode).toBe(503);
    expect(failed.json<{ error: string }>().error).toBe('TTS_ERROR');
    expect(failed.body).not.toContain(TEST_KEY);
    expect(failed.body).not.toContain('SECRET-UPSTREAM-BODY');
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(stdout.mock.calls)).not.toContain(TEST_KEY);
    expect(JSON.stringify(stderr.mock.calls)).not.toContain(TEST_KEY);

    // 3) 超时：TTS_TIMEOUT。
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      }),
    );
    const timeout = await postVoice(app, gameId, cookie, { seat: 2, text: '超时' });
    expect(timeout.statusCode).toBe(503);
    expect(timeout.json<{ error: string }>().error).toBe('TTS_TIMEOUT');
    expect(timeout.body).not.toContain(TEST_KEY);
  });

  it('CR-027 · 云端声线列表缺省/格式错/重复 → 503 TTS_UNAVAILABLE、不发 fetch、不落单声线', async () => {
    const { app, store } = await harness();
    const { gameId, cookie } = await createGame(app);
    await finishGame(store, gameId);
    enableCloud();
    const ids = Object.values(TEST_SEED_VOICE_MAP);
    const invalidValues = ['', 'S_TEST_ONLY,S_TEST_ONLY2', [...ids.slice(0, 9), ids[0]].join(',')];
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const value of invalidValues) {
      vi.stubEnv('VOLC_TTS_VOICE_IDS', value);
      const response = await postVoice(app, gameId, cookie, {
        seat: 2,
        text: '云端声线配置异常',
      });
      expect(response.statusCode).toBe(503);
      expect(response.json<{ error: string }>().error).toBe('TTS_UNAVAILABLE');
      expect(response.body).not.toContain(FALLBACK_SINGLE);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
