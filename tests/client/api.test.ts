import { describe, expect, it } from 'vitest';

import { ApiClient } from '@client/api';

/**
 * RFC-013 §5 AC-9 / API-1：真相响应用共享 schema 校验。
 *
 * 契约不一致时要**返回 null**（界面回落到「没有真相数据」），而不是把半截对象
 * 交给渲染层——那会在 UI 深处炸掉（C-151）。
 */

function clientReturning(body: unknown, ok = true) {
  return new ApiClient({
    fetchImpl: (async () =>
      new Response(JSON.stringify(body), {
        status: ok ? 200 : 403,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
  });
}

describe('RFC-026 · 自曝只认这次请求的新事件', () => {
  const request = { expectedVersion: 8, action: { type: 'SELF_EXPOSE', ts: 0, seat: 1 } } as const;
  const rejection = {
    gameId: 'g',
    seq: 9,
    visibleTo: 'self:1',
    type: 'REJECTED',
    payload: {
      actionType: 'SELF_EXPOSE',
      code: 'PHASE_MISMATCH',
      message: '阶段 NIGHT_WOLF_CHAT 不接受 SELF_EXPOSE',
    },
  };
  const success = {
    gameId: 'g',
    seq: 9,
    type: 'SELF_EXPOSE',
    visibleTo: 'public',
    payload: { seat: 1 },
  };

  it('200 里只有新拒绝时用中文反馈，旧成功和后续其他事件不能盖掉它', async () => {
    const client = clientReturning({
      version: 10,
      events: [{ ...success, seq: 7 }, rejection, { seq: 10, type: 'DAY_STARTED' }],
    });
    const result = await client.submit('g', request);
    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/当前阶段.*无法自曝/) },
    });
    if (!result.ok) expect(result.error.message).not.toMatch(/NIGHT|SELF_EXPOSE|PHASE_MISMATCH/);
  });

  it('历史拒绝不会覆盖本次真正成功的自曝', async () => {
    const client = clientReturning({
      version: 10,
      events: [{ ...rejection, seq: 8 }, success, { seq: 10, type: 'PLAYER_DIED' }],
    });
    expect(await client.submit('g', request)).toMatchObject({ ok: true });
  });

  it.each([
    { ...success, seq: 8 },
    { ...success, visibleTo: 'server' },
    { ...success, gameId: 'other' },
    { ...success, payload: { seat: 2 } },
    { ...success, seq: 10 },
  ])('缺少可核实的本人新事件时不声称自曝成功（%#）', async (event) => {
    const result = await clientReturning({ version: 9, events: [event] }).submit('g', request);
    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('尚未确认自曝结果') },
    });
  });
});

describe('truth 响应校验', () => {
  it('合法响应被解析成 TruthView', async () => {
    const client = clientReturning({
      seats: [{ seat: 1, role: 'wolf', roleLabel: '狼人', alive: true, actions: ['袭击了 2 号'] }],
      deaths: [{ seat: 2, day: 1, cause: 'wolf' }],
      wolfVotes: [{ day: 1, votes: [{ seat: 1, target: 2 }] }],
    });

    const truth = await client.truth('g');
    expect(truth?.seats[0]?.actions).toEqual(['袭击了 2 号']);
  });

  it('缺字段的响应返回 null，而不是半个对象', async () => {
    const client = clientReturning({ seats: [{ seat: 1, roleLabel: '狼人' }] });
    expect(await client.truth('g')).toBeNull();
  });

  it('403（对局进行中）返回 null', async () => {
    const client = clientReturning({ error: 'TRUTH_LOCKED' }, false);
    expect(await client.truth('g')).toBeNull();
  });
});

describe('C-171 · 非 2xx 必须抛错，不能把错误体当视图', () => {
  it('game() 对 410 抛出', async () => {
    const client = new ApiClient({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: 'GAME_EXPIRED' }), { status: 410 })) as never,
    });
    await expect(client.game('g')).rejects.toThrow(/410/);
  });
});

describe('RFC-027 · ApiClient.voiceAudio 真实响应接线', () => {
  it('按 seq 请求 synthesize 并返回真实 Blob；非 2xx 返回 null', async () => {
    let requestBody: unknown;
    let requestUrl = '';
    const client = new ApiClient({
      fetchImpl: (async (url: string, init?: RequestInit) => {
        requestUrl = String(url);
        requestBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          blob: async () => new Blob(['wav-bytes'], { type: 'audio/wav' }),
        } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    const blob = await client.voiceAudio('g', 7);
    expect(requestUrl).toContain('/api/games/g/voice/synthesize');
    expect(requestBody).toEqual({ seq: 7 });
    expect(blob).not.toBeNull();
    expect(await blob?.text()).toBe('wav-bytes');

    const failed = new ApiClient({
      fetchImpl: (async () => ({ ok: false }) as unknown as Response) as unknown as typeof fetch,
    });
    expect(await failed.voiceAudio('g', 7)).toBeNull();
  });
});

describe('RFC-031 · ApiClient.voicePostmortemAudio 赛后语音接线', () => {
  it('POST /voice/postmortem 只发 {seat,text}，成功返回 Blob；非 2xx / 网络异常返回 null', async () => {
    let requestUrl = '';
    let requestBody: unknown;
    let requestInit: RequestInit | undefined;
    const client = new ApiClient({
      fetchImpl: (async (url: string, init?: RequestInit) => {
        requestUrl = String(url);
        requestInit = init;
        requestBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          blob: async () => new Blob(['mp3-bytes'], { type: 'audio/mpeg' }),
        } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    const blob = await client.voicePostmortemAudio('g', 2, '赛后已公开的台词');
    expect(requestUrl).toContain('/api/games/g/voice/postmortem');
    expect(requestInit?.method).toBe('POST');
    expect(requestInit?.credentials).toBe('same-origin');
    expect(requestBody).toEqual({ seat: 2, text: '赛后已公开的台词' });
    expect(await blob?.text()).toBe('mp3-bytes');

    const failed = new ApiClient({
      fetchImpl: (async () => ({ ok: false }) as unknown as Response) as unknown as typeof fetch,
    });
    expect(await failed.voicePostmortemAudio('g', 2, '失败时返回 null')).toBeNull();

    const offline = new ApiClient({
      fetchImpl: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    });
    expect(await offline.voicePostmortemAudio('g', 2, '异常时返回 null')).toBeNull();
  });
});
