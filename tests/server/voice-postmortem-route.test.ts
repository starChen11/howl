import { afterEach, describe, expect, it, vi } from 'vitest';

import { POSTMORTEM_VOICE_MAX_CHARS } from '@shared/postmortem';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { characterIdsBySeat } from '../../src/character-seats';
import { resolveSeedTtsVoiceId } from '@server/voice/volc-tts';
import { TEST_VOLC_TTS_VOICE_IDS } from '../helpers/voice-seed-env';

import {
  AUDIO_BYTES,
  TEST_KEY,
  cookieOf,
  createGame,
  enableCloud,
  finishGame,
  harness,
  postVoice,
  seedIdFromUrl,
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
    const { app, store, dialogue } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { state, snapshot } = await finishGame(store, gameId);
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);
    dialogue.remember(gameId, 0, 2, '你为什么投我？', 'どうして私に入れたの？');
    dialogue.remember(gameId, 0, 2, '这是另一句赛后台词', 'もう一つ聞いていい？');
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
    expect(String(call.body['text'])).toContain('どうして私に入れたの？');
    expect(call.body.language_code).toBe('ja');
    expect(call.body.voice_settings).toMatchObject({
      instructions: [expect.stringContaining('赛后放松自然')],
    });
    expect(seedIdFromUrl(call.url)).toBe(
      resolveSeedTtsVoiceId(characterIdsBySeat(snapshot.seed)[2]),
    );
    expect(state.seed).toBe(snapshot.seed);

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

  it('赛后八名 AI 与游戏内立绘绑定一致，跨句不漂移，不能自带台词', async () => {
    const { app, store, dialogue } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { snapshot } = await finishGame(store, gameId);
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);
    const ids = characterIdsBySeat(snapshot.seed);
    for (let seat = 2; seat <= 9; seat++) {
      const text = seat + '号怎么说？';
      dialogue.remember(gameId, 0, seat, text, seat + '番はどう思う？');
      const response = await postVoice(app, gameId, cookie, { seat, text });
      expect(response.statusCode).toBe(200);
    }
    const actual = calls.map((item) => seedIdFromUrl(item.url));
    expect(new Set(actual).size).toBe(8);
    expect(actual).toEqual(
      Object.values(ids)
        .slice(1)
        .map((id) => resolveSeedTtsVoiceId(id)),
    );
    dialogue.remember(gameId, 0, 5, '再来一句', 'もう一つね。');
    expect((await postVoice(app, gameId, cookie, { seat: 5, text: '再来一句' })).statusCode).toBe(
      200,
    );
    expect(seedIdFromUrl(calls[8]?.url ?? '')).toBe(actual[3]);
    expect((await postVoice(app, gameId, cookie, { seat: 4, text: '再来一句' })).statusCode).toBe(
      503,
    );
    expect((await postVoice(app, gameId, cookie, { seat: 5, text: '伪造台词' })).statusCode).toBe(
      503,
    );
    expect(calls).toHaveLength(9);
  });

  it('AC6 · events 已释放、只剩 snapshot 仍可合成；不调用 stateOf', async () => {
    const { app, store, dialogue } = await harness();
    const { gameId, cookie } = await createGame(app);
    const { snapshot, state } = await finishGame(store, gameId, { releaseEvents: true });
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    dialogue.remember(gameId, 0, 3, '已释放局也要有声', 'まだ聞こえるよ。');
    const stateOf = vi.spyOn(GameRegistry.prototype, 'stateOf');
    const response = await postVoice(app, gameId, cookie, { seat: 3, text: '已释放局也要有声' });

    expect(response.statusCode).toBe(200);
    expect(stateOf).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(seedIdFromUrl(calls[0]?.url ?? '')).toBe(
      resolveSeedTtsVoiceId(characterIdsBySeat(state.seed)[3]),
    );
    const after = await store.get<GameRecord>(`game:${gameId}`);
    expect(after?.events).toEqual([]);
    expect(after?.snapshot).toEqual(snapshot);
  });

  it('AC6 · snapshot 没有 playerSeat 时用 record.playerSeat，映射仍与游戏内一致，玩家座仍 400', async () => {
    const { app, store, dialogue } = await harness();
    const playerSeat = 5;
    const { gameId, cookie } = await createGame(app, playerSeat);
    const { snapshot, state } = await finishGame(store, gameId, {
      playerSeat,
      omitSnapshotPlayerSeat: true,
    });
    expect(snapshot.playerSeat).toBeUndefined();
    dialogue.remember(gameId, 0, 2, '没有 playerSeat 的快照', 'いいかな？');
    enableCloud();
    const calls: CapturedCall[] = [];
    stubCloudFetch(calls);

    const response = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '没有 playerSeat 的快照',
    });
    expect(response.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(seedIdFromUrl(calls[0]?.url ?? '')).toBe(
      resolveSeedTtsVoiceId(characterIdsBySeat(state.seed)[2]),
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
    const { app, store, dialogue } = await harness();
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

    dialogue.remember(gameId, 0, 2, '字'.repeat(POSTMORTEM_VOICE_MAX_CHARS), '短く話すね。');
    const boundary = await postVoice(app, gameId, cookie, {
      seat: 2,
      text: '字'.repeat(POSTMORTEM_VOICE_MAX_CHARS),
    });
    expect(boundary.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.body['text'])).toContain('短く話すね。');
  });

  it('AC8 · provider 未配置 / 上游失败 / 超时均 503 脱敏，key 不进响应、console、stdout', async () => {
    const { app, store, dialogue } = await harness();
    const { gameId, cookie } = await createGame(app);
    await finishGame(store, gameId);

    dialogue.remember(gameId, 0, 2, '上游失败', '残念だね。');
    dialogue.remember(gameId, 0, 2, '超时', '遅かったね。');
    // 1) 没有 API key：503 且不发 fetch（CR-028 起没有本地 provider 可回落）。
    const unusedFetch = vi.fn();
    vi.stubGlobal('fetch', unusedFetch);
    vi.stubEnv('VOLC_TTS_API_KEY', '');
    vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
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
    const ids = TEST_VOLC_TTS_VOICE_IDS.split(',');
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
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
