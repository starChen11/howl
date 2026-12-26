import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe.each(['VOTE', 'SHERIFF_VOTE'] as const)('RFC-035 · %s 只认本次收到的本人回执', (type) => {
  const request = { expectedVersion: 8, action: { type, seat: 1, ts: 0, target: 8 } } as const;
  const event = {
    gameId: 'g',
    seq: 9,
    ts: 0,
    visibleTo: 'self:1',
    type: type === 'VOTE' ? 'VOTE_CAST' : 'SHERIFF_VOTE_CAST',
    payload: { seat: 1, target: 8 },
  };
  const wrongType = type === 'VOTE' ? 'SHERIFF_VOTE_CAST' : 'VOTE_CAST';

  it('成功保留版本、序号和真实目标，弃权也有票据', async () => {
    for (const target of [8, 'abstain'] as const) {
      const input = { ...request, action: { ...request.action, target } };
      const result = await clientReturning({
        version: 10,
        events: [{ ...event, payload: { seat: 1, target } }],
      }).submit('g', input);
      expect(result).toMatchObject({ ok: true, version: 10, receipt: { seq: 9, target } });
    }
  });

  it.each([
    ['旧回执', { seq: 8 }],
    ['晚于响应版本', { seq: 10 }],
    ['别局', { gameId: 'x' }],
    ['可见性不符', { visibleTo: 'self:3' }],
    ['他人', { payload: { seat: 2, target: 8 } }],
    ['错误的投票类型', { type: wrongType }],
    ['无效目标', { payload: { seat: 1, target: 0 } }],
    ['上轮已唱票', { type: 'VOTE_REVEALED' }],
  ] as const)('%s 需重读', async (_, patch) => {
    const result = await clientReturning({ version: 9, events: [{ ...event, ...patch }] }).submit(
      'g',
      request,
    );
    expect(result).toMatchObject({
      ok: false,
      version: 9,
      error: { message: expect.stringContaining('核对') },
    });
  });

  it('末票与公开唱票按序号判定，不能用前轮唱票或下一轮的本人票报成功', async () => {
    const reveal = {
      ...event,
      seq: 10,
      type: type === 'VOTE' ? 'VOTE_REVEALED' : 'SHERIFF_VOTE_REVEALED',
      visibleTo: 'public',
      payload: { votes: [{ seat: 1, target: 8 }] },
    };
    for (const events of [
      [reveal],
      [reveal, { ...event, seq: 11 }],
      [event, { ...reveal, type: 'DAY_STARTED' }],
      [event, { ...reveal, visibleTo: 'self:2' }],
    ]) {
      const result = await clientReturning({ version: 11, events }).submit('g', request);
      expect(result.ok).toBe(false);
    }
    for (const events of [
      [event, reveal],
      [reveal, event],
    ]) {
      const result = await clientReturning({ version: 10, events }).submit('g', request);
      expect(result).toMatchObject({ ok: true, version: 10, receipt: { seq: 9, target: 8 } });
    }
  });

  it('200 里的本人拒绝不能变成成功，也不会转发原始消息', async () => {
    const rejection = {
      ...event,
      type: 'REJECTED',
      payload: { code: 'PHASE_MISMATCH', actionType: type, message: 'hidden raw data' },
    };
    const result = await clientReturning({
      version: 9,
      events: [{ ...event, seq: 5 }, rejection],
    }).submit('g', request);
    expect(result).toMatchObject({
      ok: false,
      version: 9,
      error: { message: expect.stringContaining('未生效') },
    });
    expect(JSON.stringify(result)).not.toContain('hidden raw data');
  });

  it('投票动作的 410 直接标明已释放，不能当成可重选的普通失败', async () => {
    const client = new ApiClient({
      fetchImpl: async () =>
        Response.json({ error: 'GAME_EXPIRED', message: '对局已释放' }, { status: 410 }),
    });
    expect(await client.submit('g', request)).toMatchObject({ ok: false, released: true });
  });

  it.each(['VERSION_MISMATCH', 'ALREADY_APPLIED'])('409 %s 需按已知的新版本核对', async (error) => {
    const stub = new ApiClient({
      fetchImpl: async () =>
        Response.json({ version: 12, error, message: '版本有变' }, { status: 409 }),
    });
    expect(await stub.submit('g', request)).toMatchObject({
      ok: false,
      version: 12,
      error: { error },
    });
  });
});

describe('ApiClient.openStream · 续传参数、事件回调与关闭清理', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('无恢复参数保持原 URL；带恢复参数拼装 query，关闭后旧连接不再触发回调', () => {
    const created: {
      url: string;
      closed: boolean;
      onopen: (() => void) | null;
      onmessage: ((event: MessageEvent<string>) => void) | null;
      onerror: (() => void) | null;
      close: () => void;
    }[] = [];

    class FakeEventSource {
      url: string;
      closed = false;
      onopen: (() => void) | null = null;
      onmessage: ((event: MessageEvent<string>) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        this.url = url;
        created.push(this);
      }
      close() {
        this.closed = true;
      }
    }

    vi.stubGlobal('EventSource', FakeEventSource);
    const client = new ApiClient({ baseUrl: '' });

    const seen: unknown[] = [];
    const closeCold = client.openStream('g1', (message) => seen.push(message));
    expect(created[0]?.url).toBe('/api/games/g1/stream');
    closeCold();
    expect(created[0]?.closed).toBe(true);

    let opened = 0;
    let errored = 0;
    const closeRecovered = client.openStream('g1', (message) => seen.push(message), {
      after: 250,
      snapshotVersion: 45,
      snapshotRecovery: true,
      onOpen: () => {
        opened += 1;
      },
      onError: () => {
        errored += 1;
      },
    });
    expect(created[1]?.url).toBe('/api/games/g1/stream?after=250&version=45&snapshot=1');

    created[1]?.onopen?.();
    created[1]?.onmessage?.({
      data: JSON.stringify({ type: 'delta', id: 251, seat: 3, text: '你好' }),
    } as MessageEvent<string>);
    created[1]?.onmessage?.({ data: 'not-json' } as MessageEvent<string>);
    created[1]?.onerror?.();
    expect(opened).toBe(1);
    expect(errored).toBe(1);
    expect(seen).toEqual([{ type: 'delta', id: 251, seat: 3, text: '你好' }]);

    const capturedOpen = created[1]?.onopen;
    const capturedMessage = created[1]?.onmessage;
    const capturedError = created[1]?.onerror;

    closeRecovered();
    closeRecovered();
    expect(created[1]?.closed).toBe(true);
    expect(created[1]?.onopen).toBeNull();
    expect(created[1]?.onmessage).toBeNull();
    expect(created[1]?.onerror).toBeNull();

    // 迟到旧连接回调不得在关闭后再触发副作用。
    capturedOpen?.();
    capturedMessage?.({
      data: JSON.stringify({ type: 'degraded', id: 252, seat: 3, consecutive: 3 }),
    } as MessageEvent<string>);
    capturedError?.();
    expect(opened).toBe(1);
    expect(errored).toBe(1);
    expect(seen).toEqual([{ type: 'delta', id: 251, seat: 3, text: '你好' }]);
  });
});
