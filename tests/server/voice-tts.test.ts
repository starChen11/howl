import { describe, expect, it } from 'vitest';

import { stateWithRoles, FIXTURE_ROLES } from '../fixtures/states';
import { createVoiceTtsCache, isVoiceTtsConfigured, synthesizeVoice } from '@server/voice/tts';
import { voiceSynthesisRequest } from '@server/voice/request';
import { PERSONAS } from '@engine/personas';
import { voiceProfileForPersona } from '@server/voice/profiles';
import type { EventEnvelope } from '@shared/events';
import type { GameState } from '@shared/domain';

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
    const result = voiceSynthesisRequest({ playerSeat: 1, events }, stateWithVoice(), 2);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.text).toBe('我觉得 3 号有问题。');
    expect(result.request.voiceId).toBe('voice-careful');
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
    const result = voiceSynthesisRequest({ playerSeat: 1, events }, stateWithVoice(), 2);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.instruction).toContain('查杀');
  });

  it('把别的席位对当前发言者的查杀声明接进 otherClaims，产生被查杀反驳语气', () => {
    const events = [
      event(
        1,
        'AI_THOUGHT',
        {
          seat: 3,
          phase: 'DAY_SPEECH',
          claim: { role: 'seer', checks: [{ target: 2, result: 'wolf' }] },
        },
        'self:3',
      ),
      event(2, 'SPEECH', { seat: 2, text: '我不是狼，我是好人。' }),
    ];
    const result = voiceSynthesisRequest({ playerSeat: 1, events }, stateWithVoice(), 2);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.instruction).toContain('被查杀后的反驳');
  });

  it('旧阶段的 claim 不进入当前阶段的 otherClaims', () => {
    const events = [
      event(
        1,
        'AI_THOUGHT',
        {
          seat: 3,
          phase: 'DAY_LAST_WORDS',
          claim: { role: 'seer', checks: [{ target: 2, result: 'wolf' }] },
        },
        'self:3',
      ),
      event(2, 'SPEECH', { seat: 2, text: '我来说两句。' }),
    ];
    const result = voiceSynthesisRequest({ playerSeat: 1, events }, stateWithVoice(), 2);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.instruction).not.toContain('被查杀后的反驳');
  });

  it('拒绝别人的狼聊、玩家自己的发言和非发言事件', () => {
    const state = stateWithVoice();
    const events = [
      event(1, 'SPEECH', { seat: 1, text: '我自己的话' }),
      event(2, 'WOLF_CHAT_POSTED', { seat: 2, text: '狼聊' }, 'self:2'),
      event(3, 'VOTE_REVEALED', { votes: [] }),
    ];
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 1)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 2)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 3)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(voiceSynthesisRequest({ playerSeat: 1, events }, state, 999)).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe('RFC-027 · sidecar client', () => {
  it('没有 HOWL_TTS_URL 时明确不可用，不发请求', async () => {
    let called = 0;
    const result = await synthesizeVoice(
      { text: '你好', voiceId: 'voice-blunt', instruction: '自然' },
      {
        env: {},
        fetchImpl: (async () => {
          called += 1;
          return new Response();
        }) as typeof fetch,
      },
    );
    expect(result).toMatchObject({ ok: false, code: 'TTS_UNAVAILABLE' });
    expect(called).toBe(0);
  });

  it('配置了 sidecar 后返回 WAV 字节；超时/失败有明确错误码', async () => {
    const ok = await synthesizeVoice(
      { text: '你好', voiceId: 'voice-blunt', instruction: '自然' },
      {
        env: { HOWL_TTS_URL: 'http://127.0.0.1:8765/' },
        fetchImpl: (async (url: string, init?: RequestInit) => {
          expect(String(url)).toBe('http://127.0.0.1:8765/synthesize');
          expect(JSON.parse(String(init?.body))).toMatchObject({ text: '你好' });
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { 'content-type': 'audio/wav' },
          });
        }) as unknown as typeof fetch,
      },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect([...ok.audio]).toEqual([1, 2, 3]);

    const failed = await synthesizeVoice(
      { text: '你好', voiceId: 'voice-blunt', instruction: '自然' },
      {
        env: { HOWL_TTS_URL: 'http://127.0.0.1:8765' },
        fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch,
      },
    );
    expect(failed).toMatchObject({ ok: false, code: 'TTS_ERROR' });
  });

  it('同一 voiceId / instruction / text 命中结果缓存，换 instruction 会重新请求', async () => {
    const cache = createVoiceTtsCache();
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return new Response(new Uint8Array([called]), { headers: { 'content-type': 'audio/wav' } });
    }) as unknown as typeof fetch;
    const request = { text: '缓存测试', voiceId: 'voice-blunt', instruction: '自然' };
    const env = { HOWL_TTS_URL: 'http://127.0.0.1:8765' };
    await synthesizeVoice(request, { env, fetchImpl, cache });
    await synthesizeVoice(request, { env, fetchImpl, cache });
    expect(called).toBe(1);
    await synthesizeVoice({ ...request, instruction: '激动' }, { env, fetchImpl, cache });
    expect(called).toBe(2);
  });

  it('HOWL_TTS_ENABLED=0 关闭合成；=1 时使用默认本地地址', async () => {
    expect(
      isVoiceTtsConfigured({ HOWL_TTS_URL: 'http://127.0.0.1:8765', HOWL_TTS_ENABLED: '0' }),
    ).toBe(false);
    expect(isVoiceTtsConfigured({ HOWL_TTS_ENABLED: '1' })).toBe(true);
    let url = '';
    await synthesizeVoice(
      { text: '默认地址', voiceId: 'voice-blunt', instruction: '自然' },
      {
        env: { HOWL_TTS_ENABLED: '1' },
        fetchImpl: (async (input: string) => {
          url = String(input);
          return new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/wav' } });
        }) as unknown as typeof fetch,
      },
    );
    expect(url).toBe('http://127.0.0.1:8765/synthesize');
  });
});

describe('RFC-027 · voice profile', () => {
  it('每局 8 个 AI 人格取到的声线不重复，玩家没有声线不播', () => {
    // 已有 engine 测试保证 persona 按种子分配且互不重复；这里断言 12 张档案表无重。
    const profiles = PERSONAS.map((persona) => voiceProfileForPersona(persona.id));
    expect(new Set(profiles.map((profile) => profile.id)).size).toBe(PERSONAS.length);
    expect(voiceProfileForPersona('blunt').id).toBe('voice-blunt');
  });
});
