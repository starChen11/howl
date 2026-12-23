import { afterEach, describe, expect, it, vi } from 'vitest';

import { completeText } from '@server/llm/complete-text';
import { LlmError } from '@server/llm/client';
import type { LlmConfig } from '@server/llm/config';
import { CallMetaLog } from '@server/llm/meta';

/**
 * RFC-023 B4 · 纯文本模型调用的配置、重试、超时、日志与空正文约束。
 *
 * AI-2 / AI-3 / AI-7：温度、输出上限、超时、重试与 CallMeta 都必须来自集中配置并记录。
 */

const CONFIG: LlmConfig = {
  apiKey: 'test-key',
  model: 'deepseek-flash',
  thinking: true,
  temperature: 0.42,
  maxOutputTokens: 12_345,
  timeoutMs: 50,
  maxRetries: 1,
};

const MESSAGES = [
  { role: 'system' as const, content: '系统提示' },
  { role: 'user' as const, content: '用户问题' },
];

const CONTEXT = {
  gameId: 'g',
  seat: 3,
  seq: 5,
  day: 2,
  phase: 'POSTMORTEM' as const,
};

function chatResponse(content: string, usage = { prompt_tokens: 11, completion_tokens: 7 }) {
  return new Response(
    JSON.stringify({
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('RFC-023 B4 · completeText 读取集中配置并记录 CallMeta', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('赛后只受配置总预算约束，第二次尝试可以超过对局的 30 秒上限', async () => {
    vi.useFakeTimers();
    const metaLog = new CallMetaLog();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(chatResponse('')), 20_000)),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(chatResponse('已完成')), 15_000)),
      );
    const outcome = completeText({ ...CONFIG, timeoutMs: 40_000 }, MESSAGES, {
      ...CONTEXT,
      metaLog,
      fetchImpl,
    }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(await outcome).toBe('已完成');
    expect(metaLog.all()).toMatchObject([
      { attempt: 1, latencyMs: 20_000, failure: 'EMPTY_CONTENT' },
      { attempt: 2, latencyMs: 15_000, ok: true },
    ]);
  });

  it.each(['TIMEOUT', 'ABORTED'])('外部信号先触发 %s，按首个原因结束', async (failure) => {
    vi.useFakeTimers();
    const metaLog = new CallMetaLog();
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => {
      if (failure === 'TIMEOUT') controller.abort(new DOMException('SECRET', 'TimeoutError'));
      else {
        controller.abort();
        vi.setSystemTime(Date.now() + CONFIG.timeoutMs);
      }
      return chatResponse('迟到');
    });
    await expect(
      completeText(CONFIG, MESSAGES, {
        ...CONTEXT,
        metaLog,
        fetchImpl,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: failure });
    expect(metaLog.all()).toMatchObject([{ failure }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('temperature / max_tokens / model 来自 config，CallMeta 含耗时与 token', async () => {
    let body: {
      model?: string;
      temperature?: number;
      max_tokens?: number;
      messages?: unknown;
    } = {};
    const log = new CallMetaLog();
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as typeof body;
      return new Response(
        JSON.stringify({
          id: 'x',
          choices: [{ index: 0, message: { role: 'assistant', content: '  回答正文  ' } }],
          usage: {
            prompt_tokens: 11,
            completion_tokens: 7,
            prompt_tokens_details: { cached_tokens: 3 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const result = await completeText(CONFIG, MESSAGES, {
      ...CONTEXT,
      metaLog: log,
      fetchImpl,
    });

    expect(result).toBe('回答正文');
    expect(body.model).toBe('deepseek-flash');
    expect(body.temperature).toBe(0.42);
    expect(body.max_tokens).toBe(12_345);
    expect(body.messages).toEqual(MESSAGES);
    expect(log.size).toBe(1);
    const meta = log.all()[0];
    expect(meta).toMatchObject({
      gameId: 'g',
      seat: 3,
      seq: 5,
      day: 2,
      phase: 'POSTMORTEM',
      model: 'deepseek-flash',
      thinking: true,
      attempt: 1,
      ok: true,
      inputTokens: 11,
      outputTokens: 7,
      cachedTokens: 3,
    });
    expect(typeof meta?.latencyMs).toBe('number');
  });

  it('空正文按失败抛出 INVALID_OUTPUT，不再静默返回空串', async () => {
    const log = new CallMetaLog();
    const fetchImpl = (async () => chatResponse('   ')) as unknown as typeof fetch;
    await expect(
      completeText(CONFIG, MESSAGES, {
        ...CONTEXT,
        metaLog: log,
        fetchImpl,
      }),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof LlmError && error.code === 'INVALID_OUTPUT',
    );
    expect(log.all()[0]?.ok).toBe(false);
    expect(log.all()[0]?.errorCode).toBe('INVALID_OUTPUT');
  });

  it('空正文会按 config.maxRetries 重试，两次尝试分别记 CallMeta', async () => {
    const log = new CallMetaLog();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return chatResponse(calls === 1 ? '' : '第二次有正文');
    }) as unknown as typeof fetch;
    const result = await completeText({ ...CONFIG, maxRetries: 1 }, MESSAGES, {
      ...CONTEXT,
      metaLog: log,
      fetchImpl,
    });
    expect(result).toBe('第二次有正文');
    expect(calls).toBe(2);
    expect(log.all().map((meta) => meta.attempt)).toEqual([1, 2]);
    expect(log.all().map((meta) => meta.ok)).toEqual([false, true]);
    expect(log.all()[0]?.errorCode).toBe('INVALID_OUTPUT');
  });

  it('重试次数来自 config.maxRetries；5xx 重试后仍失败抛脱敏 SERVER_ERROR', async () => {
    const log = new CallMetaLog();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: 'SECRET-BODY' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    await expect(
      completeText({ ...CONFIG, maxRetries: 2 }, MESSAGES, { ...CONTEXT, metaLog: log, fetchImpl }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(LlmError);
      expect((error as LlmError).code).toBe('SERVER_ERROR');
      expect((error as LlmError).message).not.toContain('SECRET-BODY');
      return true;
    });
    expect(calls).toBe(3);
    expect(log.all().map((meta) => meta.attempt)).toEqual([1, 2, 3]);
    expect(log.all().every((meta) => meta.ok === false)).toBe(true);
  });

  it('超时来自 config.timeoutMs 并记为 TIMEOUT', async () => {
    const log = new CallMetaLog();
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        if (signal === null || signal === undefined) {
          reject(new Error('缺少 signal'));
          return;
        }
        signal.addEventListener('abort', () => {
          reject(signal.reason ?? new DOMException('timeout', 'TimeoutError'));
        });
      })) as unknown as typeof fetch;

    await expect(
      completeText({ ...CONFIG, timeoutMs: 10, maxRetries: 0 }, MESSAGES, {
        ...CONTEXT,
        metaLog: log,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(log.size).toBe(1);
    expect(log.all()[0]?.errorCode).toBe('TIMEOUT');
  });
});
