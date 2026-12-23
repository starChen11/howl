import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { decide, type DecideInput } from '@server/llm/client';
import { completeText } from '@server/llm/complete-text';
import { DEFAULT_LLM_CONFIG } from '@server/llm/config';
import { DecisionLog } from '@server/llm/decision-log';
import { CallMetaLog } from '@server/llm/meta';
import { CTX } from './client-fixture';

// RFC-006 AC-3/5/6/8/12/23。所有请求走 SDK + 假 fetch。
const CONFIG = { ...DEFAULT_LLM_CONFIG, apiKey: 'SECRET-KEY' };
const INPUT: DecideInput = {
  gameId: 'game',
  seq: 9,
  mode: 'slaughter-side',
  instruction: 'SECRET-PROMPT',
  ctx: { ...CTX, phase: 'DAY_SPEECH', pending: 'speak' },
};
const GOOD = JSON.stringify({ action: 'speak', speech: 'SECRET-SPEECH', reason: 'SECRET-REASON' });
const PARTIAL = { prompt_tokens: 0, prompt_cache_hit_tokens: 0 };
const EXPECTED_PARTIAL = { inputTokens: 0, outputTokens: null, cachedTokens: 0 };
const NO_USAGE = { inputTokens: null, outputTokens: null, cachedTokens: null };

function json(content = GOOD) {
  return Response.json({ choices: [{ message: { content } }], usage: PARTIAL });
}

function chunk(content: string) {
  return { choices: [{ delta: { content, reasoning_content: 'SECRET-HIDDEN' } }] };
}

function stream(...events: unknown[]) {
  const data = events.map((event) => (typeof event === 'string' ? event : JSON.stringify(event)));
  return new Response(data.map((part) => 'data: ' + part + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe.each(['普通决策', '流式决策', '赛后文本'])('%s', (kind) => {
  const streaming = kind === '流式决策';
  const reply = (content = GOOD) =>
    streaming ? stream(chunk(content), { choices: [], usage: PARTIAL }, '[DONE]') : json(content);
  function invoke(
    fetchImpl: typeof fetch,
    metaLog: CallMetaLog,
    signal?: AbortSignal,
    maxRetries = 1,
  ) {
    const config = { ...CONFIG, maxRetries };
    const options = signal ? { signal } : {};
    if (kind === '赛后文本') {
      return completeText(config, [{ role: 'user', content: 'SECRET-PROMPT' }], {
        gameId: INPUT.gameId,
        seat: 1,
        fetchImpl,
        metaLog,
        ...options,
      });
    }
    return decide(
      { config, fetchImpl, metaLog },
      {
        ...INPUT,
        ...options,
        ...(streaming ? { onDelta: vi.fn() } : {}),
      },
    );
  }

  it.each([
    [
      'NETWORK',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
    ['RATE_LIMITED', () => new Response(null, { status: 429 })],
    ['SERVER_ERROR', () => new Response(null, { status: 503 })],
    ['EMPTY_CONTENT', () => reply('  ')],
    [
      'PARSE_ERROR',
      () => (streaming ? stream('SECRET-RAW', '[DONE]') : new Response('SECRET-RAW')),
    ],
  ] as const)('%s 仅重试一次，使用本次实际用量', async (failure, first) => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => first())
      .mockImplementation(async () => json());
    await invoke(fetchImpl, metaLog);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(metaLog.all()).toMatchObject([
      {
        attempt: 1,
        ok: false,
        failure,
        ...(failure === 'EMPTY_CONTENT' ? EXPECTED_PARTIAL : NO_USAGE),
      },
      { attempt: 2, ok: true, ...EXPECTED_PARTIAL },
    ]);
    expect(JSON.stringify(metaLog.all())).not.toContain('SECRET-');
  });

  it.each([
    [
      'UNKNOWN',
      () => {
        throw new Error('SECRET-EXCEPTION');
      },
    ],
    ['BAD_REQUEST', () => new Response('SECRET-RAW', { status: 400 })],
    [
      'TIMEOUT',
      () => {
        throw new DOMException('SECRET-TIMEOUT', 'TimeoutError');
      },
    ],
    [
      'ABORTED',
      () => {
        throw new DOMException('SECRET-ABORT', 'AbortError');
      },
    ],
  ] as const)('%s 不重试且错误脱敏', async (failure, first) => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () => first());
    const error = await invoke(fetchImpl, metaLog).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: failure });
    expect(inspect([error, metaLog.all()], { depth: null, showHidden: true })).not.toContain(
      'SECRET-',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(metaLog.all()).toMatchObject([{ attempt: 1, ok: false, failure, ...NO_USAGE }]);
  });

  it('服务端失败且配置零重试，保留响应中的可用用量，剔除敏感原文', async () => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () =>
      Response.json(
        {
          error: { message: 'SECRET-RAW SECRET-KEY SECRET-PROMPT SECRET-SPEECH SECRET-HIDDEN' },
          usage: PARTIAL,
        },
        { status: 500 },
      ),
    );
    const error = await invoke(fetchImpl, metaLog, undefined, 0).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'SERVER_ERROR' });
    expect(inspect([error, metaLog.all()], { depth: null, showHidden: true })).not.toContain(
      'SECRET-',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(metaLog.all()).toMatchObject([
      { ok: false, failure: 'SERVER_ERROR', ...EXPECTED_PARTIAL },
    ]);
  });

  it('收到成功响应头后连接中断，记失败', async () => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('terminated'));
            },
          }),
          { headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json' } },
        ),
    );
    await expect(invoke(fetchImpl, metaLog, undefined, 0)).rejects.toMatchObject({
      code: 'NETWORK',
    });
    expect(metaLog.all()).toMatchObject([{ ok: false, failure: 'NETWORK', ...NO_USAGE }]);
  });

  it('取消发生在 SDK 发出请求前，调用数为零', async () => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () => reply());
    const controller = new AbortController();
    const pending = invoke(fetchImpl, metaLog, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(metaLog.size).toBe(0);
  });

  it('发出后取消，忽略不响应信号的迟到正文，记一次取消', async () => {
    const metaLog = new CallMetaLog();
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => {
      controller.abort();
      return reply();
    });
    await expect(invoke(fetchImpl, metaLog, controller.signal)).rejects.toMatchObject({
      code: 'ABORTED',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(metaLog.all()).toMatchObject([{ ok: false, failure: 'ABORTED' }]);
  });
});

describe('同一决策共享时限和去重键', () => {
  it('并发和完成后的重复调用均不发送', async () => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () => json());
    const deps = { config: CONFIG, metaLog, fetchImpl, decisionLog: new DecisionLog() };
    const results = await Promise.all([decide(deps, INPUT), decide(deps, INPUT)]);
    expect(results[0]).toHaveProperty('decision');
    expect(results[1]).toEqual({ duplicate: true });
    expect(await decide(deps, INPUT)).toEqual({ duplicate: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(metaLog.size).toBe(1);
  });

  it('发出前已到点或已取消，均不发请求不记账', async () => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () => json());
    const deps = { config: CONFIG, metaLog, fetchImpl, decisionLog: new DecisionLog() };
    await expect(decide(deps, { ...INPUT, deadlineAt: Date.now() })).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    await expect(decide(deps, { ...INPUT, signal: AbortSignal.abort() })).rejects.toMatchObject({
      code: 'ABORTED',
    });
    const controller = new AbortController();
    const pending = decide(deps, { ...INPUT, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(metaLog.size).toBe(0);
    await expect(decide(deps, INPUT)).resolves.toHaveProperty('decision');
  });

  it.each([
    { phaseMs: 50, timeoutMs: 200, end: 50 },
    { phaseMs: 200, timeoutMs: 100, end: 100 },
    { phaseMs: 50_000, timeoutMs: 45_000, end: 30_000 },
  ])(
    '阶段 $phaseMs 毫秒，配置 $timeoutMs 毫秒，重试仍在 $end 毫秒截止',
    async ({ phaseMs, timeoutMs, end }) => {
      vi.useFakeTimers();
      const metaLog = new CallMetaLog();
      let late: (() => void) | undefined;
      let signal: AbortSignal | null | undefined;
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(
          () => new Promise((resolve) => setTimeout(() => resolve(json('{}')), 20)),
        )
        .mockImplementation(
          (_url, init) =>
            new Promise((resolve) => {
              signal = init?.signal;
              late = () => resolve(json());
            }),
        );
      const config = { ...CONFIG, timeoutMs };
      const outcome = decide(
        { config, metaLog, fetchImpl },
        { ...INPUT, deadlineAt: Date.now() + phaseMs },
      ).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(end - 1);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const atDeadline = metaLog.all();
      late?.();
      expect(await outcome).toMatchObject({ code: 'TIMEOUT' });
      expect(signal?.aborted).toBe(true);
      expect(atDeadline).toMatchObject([
        { attempt: 1, failure: 'SCHEMA_ERROR', latencyMs: 20, ...EXPECTED_PARTIAL },
        { attempt: 2, failure: 'TIMEOUT', latencyMs: end - 20, ...NO_USAGE },
      ]);
      expect(metaLog.all()).toEqual(atDeadline);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );

  it('回包时已到点，无论正文是否合法均不交付也不重试', async () => {
    vi.useFakeTimers();
    for (const content of ['{}', GOOD]) {
      const metaLog = new CallMetaLog();
      const deadlineAt = Date.now() + 100;
      const fetchImpl = vi.fn(async () => {
        vi.setSystemTime(deadlineAt);
        return json(content);
      });
      await expect(
        decide({ config: CONFIG, metaLog, fetchImpl }, { ...INPUT, deadlineAt }),
      ).rejects.toMatchObject({ code: 'TIMEOUT' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(metaLog.all()).toMatchObject([{ ok: false, failure: 'TIMEOUT' }]);
    }
  });
});

describe('结构化正文与流式结束标记', () => {
  const usage = { choices: [], usage: PARTIAL };
  it('未读完的流到点时取消读取，保留分包用量', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const metaLog = new CallMetaLog();
    const body = new ReadableStream({
      start(controller) {
        const tail = { choices: [], usage: { completion_tokens: 5 } };
        for (const part of [chunk(GOOD), usage, tail]) {
          controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(part) + '\n\n'));
        }
      },
      cancel,
    });
    const fetchImpl = async () => new Response(body);
    const pending = decide(
      { config: CONFIG, metaLog, fetchImpl },
      {
        ...INPUT,
        onDelta: vi.fn(),
        deadlineAt: Date.now() + 10,
      },
    ).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    expect(await pending).toMatchObject({ code: 'TIMEOUT' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(metaLog.all()).toMatchObject([
      { failure: 'TIMEOUT', ...EXPECTED_PARTIAL, outputTokens: 5 },
    ]);
  });

  it.each([
    ['普通 JSON 解析失败', 'PARSE_ERROR', () => json('SECRET-RAW'), false],
    ['普通决策无 reason', 'SCHEMA_ERROR', () => json('{}'), false],
    ['普通只返回用量', 'EMPTY_CONTENT', () => Response.json(usage), false],
    ['流式只返回用量', 'EMPTY_CONTENT', () => stream(usage, '[DONE]'), true],
    ['流式正文不是 JSON', 'PARSE_ERROR', () => stream(chunk('SECRET-RAW'), usage, '[DONE]'), true],
    ['流式决策无 reason', 'SCHEMA_ERROR', () => stream(chunk('{}'), usage, '[DONE]'), true],
    ['可解析的正文和用量后断流', 'NETWORK', () => stream(chunk(GOOD), usage), true],
    ['用量后坏包', 'PARSE_ERROR', () => stream(usage, 'SECRET-RAW', '[DONE]'), true],
    [
      '用量后无明确状态的错误',
      'UNKNOWN',
      () => stream(usage, { error: { message: 'SECRET-RAW' } }, '[DONE]'),
      true,
    ],
  ] as const)('%s', async (_name, failure, reply, streaming) => {
    const metaLog = new CallMetaLog();
    const fetchImpl = vi.fn(async () => reply());
    const config = { ...CONFIG, maxRetries: 0 };
    const error = await decide(
      { config, fetchImpl, metaLog },
      {
        ...INPUT,
        ...(streaming ? { onDelta: vi.fn() } : {}),
      },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ failure });
    expect(inspect([error, metaLog.all()], { depth: null, showHidden: true })).not.toContain(
      'SECRET-',
    );
    expect(metaLog.all()).toMatchObject([{ ok: false, failure, ...EXPECTED_PARTIAL }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('流式累计分包用量，主动取消后保留已收到的输入和缓存，不再吐出新片段', async () => {
    const controller = new AbortController();
    const metaLog = new CallMetaLog();
    const onDelta = vi.fn(() => controller.abort());
    const fetchImpl = vi.fn(async () =>
      stream(usage, chunk('{"speech":"甲'), chunk('乙"}'), '[DONE]'),
    );
    await expect(
      decide(
        { config: CONFIG, metaLog, fetchImpl },
        {
          ...INPUT,
          signal: controller.signal,
          onDelta,
        },
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(onDelta.mock.calls).toEqual([['甲']]);
    expect(metaLog.all()).toMatchObject([{ failure: 'ABORTED', ...EXPECTED_PARTIAL }]);
  });
});
