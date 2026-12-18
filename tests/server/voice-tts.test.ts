import { describe, expect, it } from 'vitest';

import { stateWithRoles, FIXTURE_ROLES } from '../fixtures/states';
import { createVoiceTtsCache, isVoiceTtsConfigured, synthesizeVoice } from '@server/voice/tts';
import { voiceSynthesisRequest } from '@server/voice/request';
import type { EventEnvelope } from '@shared/events';
import type { GameState } from '@shared/domain';

import { TEST_VOLC_TTS_VOICE_IDS } from '../helpers/voice-seed-env';

function stateWithVoice(): GameState {
  const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
  state.phase = 'DAY_SPEECH';
  state.seats = state.seats.map((seat) =>
    seat.seat === 2
      ? { ...seat, personaId: 'careful' }
      : seat.seat === 3
        ? { ...seat, personaId: 'blunt' }
        : seat,
  );
  return state;
}

function event(seq: number, type: string, payload: unknown, visibleTo = 'public'): EventEnvelope {
  return { gameId: 'g', seq, ts: seq, type, visibleTo, payload } as EventEnvelope;
}

describe('RFC-027 · voice synthesis request', () => {
  it('从公开的 SPEECH 事件取文本、声线和人格演绎指令', () => {
    const events = [
      event(1, 'PHASE_CHANGED', { from: 'DAY_ANNOUNCE', to: 'DAY_SPEECH' }),
      event(2, 'SPEECH', { seat: 2, text: '我觉得 3 号有问题。' }),
    ];
    const result = voiceSynthesisRequest(
      { playerSeat: 1, events },
      stateWithVoice(),
      2,
      'vpack-01',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.text).toBe('我觉得 3 号有问题。');
    expect(result.request.voiceId).toBe('vpack-01');
    expect(result.request.instruction).toContain('白天发言');
  });

  it('把紧邻的 AI_THOUGHT.claim 查杀写进演绎指令', () => {
    const events = [
      event(2, 'SPEECH', { seat: 3, text: '我查杀 2 号。' }),
      event(
        3,
        'AI_THOUGHT',
        {
          seat: 3,
          phase: 'DAY_SPEECH',
          claim: { role: 'seer', checks: [{ target: 2, result: 'wolf' }] },
        },
        'self:3',
      ),
    ];
    const result = voiceSynthesisRequest(
      { playerSeat: 1, events },
      stateWithVoice(),
      2,
      'vpack-02',
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.instruction).toContain('查杀');
  });

  it('拒绝别人的狼聊、玩家自己的发言和非发言事件', () => {
    const state = stateWithVoice();
    const events = [
      event(1, 'SPEECH', { seat: 1, text: '我自己的话' }),
      event(2, 'WOLF_CHAT_POSTED', { seat: 2, text: '狼聊' }, 'self:2'),
      event(3, 'VOTE_REVEALED', { votes: [] }),
    ];
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 1, 'vpack-01')).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 2, 'vpack-01')).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 3, 'vpack-01')).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 999, 'vpack-01')).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('没有声线包分配出的 vpack id 时拒发，不再回退人格声线', () => {
    const events = [event(2, 'SPEECH', { seat: 2, text: '没有声线' })];
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, stateWithVoice(), 2, '')).toMatchObject(
      {
        ok: false,
        status: 400,
      },
    );
  });
});

describe('CR-028 · 云端-only TTS 配置', () => {
  it('API key 与合法 10 条声线列表同时存在才启用；缺一项或列表非法都不可用', () => {
    expect(isVoiceTtsConfigured({})).toBe(false);
    expect(isVoiceTtsConfigured({ VOLC_TTS_API_KEY: 'test-key' })).toBe(false);
    expect(isVoiceTtsConfigured({ VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS })).toBe(false);
    expect(
      isVoiceTtsConfigured({
        VOLC_TTS_API_KEY: 'test-key',
        VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
      }),
    ).toBe(true);

    const ids = TEST_VOLC_TTS_VOICE_IDS.split(',');
    for (const bad of ['', 'S_TEST_ONE', [...ids.slice(0, 9), ids[0]].join(',')]) {
      expect(
        isVoiceTtsConfigured({
          VOLC_TTS_API_KEY: 'test-key',
          VOLC_TTS_VOICE_IDS: bad,
        }),
      ).toBe(false);
    }
  });

  it('没有云端配置时 synthesizeVoice 返回 TTS_UNAVAILABLE 且不发 fetch', async () => {
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return new Response();
    }) as typeof fetch;
    for (const env of [
      {},
      { VOLC_TTS_API_KEY: 'test-key' },
      { VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS },
    ]) {
      expect(
        await synthesizeVoice(
          { text: '你好', voiceId: 'vpack-01', instruction: '自然' },
          { env, fetchImpl },
        ),
      ).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    }
    expect(called).toBe(0);
  });

  it('配置齐全后只向 Seed TTS 3.0 云端发一次请求（缓存命中）', async () => {
    const cache = createVoiceTtsCache();
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      const lines = [
        JSON.stringify({ event: 'audio', audio: Buffer.from([1, 2]).toString('base64') }),
        JSON.stringify({ event: 'final', is_final: true }),
      ].join('\n');
      return new Response(`${lines}\n`, { headers: { 'content-type': 'text/plain' } });
    }) as typeof fetch;
    const env = {
      VOLC_TTS_API_KEY: 'test-key',
      VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
    };
    const request = { text: '你好', voiceId: 'vpack-01', instruction: '自然' };
    const first = await synthesizeVoice(request, { env, fetchImpl, cache });
    const second = await synthesizeVoice(request, { env, fetchImpl, cache });
    expect(first).toMatchObject({ ok: true, contentType: 'audio/mpeg' });
    expect(second).toMatchObject({ ok: true, contentType: 'audio/mpeg' });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('https://voice.cn-beijing.volces.com/api/v3/text-to-speech/');
    expect(urls[0]).not.toContain('/synthesize');
  });
});
