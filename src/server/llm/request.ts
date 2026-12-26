import OpenAI from 'openai';

import type { LlmConfig } from './config';
import type { CallMeta, CallMetaSink } from './meta';
import { LlmError, mapError, RETRYABLE } from './request-error';
import { collectUsage, readResponse, type Tokens } from './request-response';
import { withUsageScope, usageMetaLog } from './usage';

type Messages = { role: 'system' | 'user' | 'assistant'; content: string }[];

interface RequestOptions<T> {
  config: LlmConfig;
  baseURL: string;
  fetchImpl: typeof fetch | undefined;
  metaLog: CallMetaSink | undefined;
  context: Pick<CallMeta, 'gameId' | 'seat' | 'seq' | 'day' | 'phase' | 'selection'>;
  deadlineAt: number;
  signal: AbortSignal | undefined;
  messages: Messages | (() => Messages);
  maxTokens: (attempt: number) => number;
  onSend?: (() => void) | undefined;
  onDelta?: ((text: string) => void) | undefined;
  onRetry?: (() => void) | undefined;
  parse: (content: string) => T;
}

function stopped(deadlineAt: number, signal?: AbortSignal): LlmError | undefined {
  if (Date.now() >= deadlineAt) return new LlmError('TIMEOUT');
  if (signal?.aborted) {
    return new LlmError(signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'ABORTED');
  }
}

/** 普通决策、流式决策和赛后文本共用同一条计时、记账和重试路径。 */
export async function runRequest<T>(
  options: RequestOptions<T>,
): Promise<{ value: T; meta: CallMeta }> {
  if (options.metaLog && options.metaLog !== usageMetaLog) return sendAttempts(options);
  return withUsageScope(options.context.gameId, options.signal, (signal, metaLog) =>
    sendAttempts({ ...options, signal, metaLog }),
  );
}

async function sendAttempts<T>(options: RequestOptions<T>): Promise<{ value: T; meta: CallMeta }> {
  const { config, deadlineAt, signal } = options;
  const metaLog = options.metaLog ?? usageMetaLog;
  for (let attempt = 1; attempt <= 1 + config.maxRetries; attempt += 1) {
    const stop = stopped(deadlineAt, signal);
    if (stop) throw stop;
    const controller = new AbortController();
    const abort = () => controller.abort(stopped(deadlineAt, signal));
    const timeout = setTimeout(
      () => controller.abort(new LlmError('TIMEOUT')),
      deadlineAt - Date.now(),
    );
    signal?.addEventListener('abort', abort, { once: true });
    // 部分传输层只在收到响应头前响应 signal。读取正文乃至等待迟到的 fetch 也必须准时结束。
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
        once: true,
      });
    });
    function checkActive(): void {
      if (Date.now() >= deadlineAt) controller.abort(new LlmError('TIMEOUT'));
      controller.signal.throwIfAborted();
    }

    const tokens: Tokens = { inputTokens: null, outputTokens: null, cachedTokens: null };
    let sentAt: number | undefined;
    const send: typeof fetch = async (url, init) => {
      // SDK 在调用 fetch 之前有异步准备步骤。只有真正发送才开始本次尝试的计时。
      checkActive();
      sentAt = Date.now();
      options.onSend?.();
      const response = await Promise.race([(options.fetchImpl ?? fetch)(url, init), cancelled]);
      if (response.ok) return response;
      // SDK 抛出的 APIError 只含 error 子对象，先收集最外层用量。只交还状态码。
      const body: unknown = await response.json().catch(() => undefined);
      collectUsage(tokens, body);
      return new Response(null, { status: response.status });
    };

    async function request(): Promise<T> {
      const client = new OpenAI({
        apiKey: config.apiKey,
        baseURL: options.baseURL,
        fetch: send,
        maxRetries: 0,
        logLevel: 'off',
      });
      const stream = attempt === 1 && options.onDelta !== undefined;
      if (attempt > 1) options.onRetry?.();
      const response = await client.chat.completions
        .create(
          {
            model: config.model,
            messages:
              typeof options.messages === 'function' ? options.messages() : options.messages,
            temperature: config.temperature,
            max_tokens: options.maxTokens(attempt),
            ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
          },
          { signal: controller.signal },
        )
        .asResponse();
      checkActive();
      const content = await readResponse(
        response,
        tokens,
        controller,
        stream
          ? (text) => {
              checkActive();
              options.onDelta?.(text);
            }
          : undefined,
      );
      checkActive();
      if (!content.trim()) throw new LlmError('EMPTY_CONTENT');
      return options.parse(content);
    }

    let outcome: { value: T } | { error: LlmError };
    try {
      const value = await Promise.race([request(), cancelled]);
      checkActive();
      outcome = { value };
    } catch (error) {
      // 取消与超时可能发生在相邻的微任务之间，以第一次中止的原因为准。
      outcome = {
        error: controller.signal.aborted
          ? mapError(controller.signal.reason)
          : (stopped(deadlineAt, signal) ?? mapError(error)),
      };
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }

    if (sentAt === undefined) throw 'error' in outcome ? outcome.error : new LlmError('UNKNOWN');
    const meta: CallMeta = {
      ...options.context,
      model: config.model,
      thinking: config.thinking,
      attempt,
      latencyMs: Math.max(0, Date.now() - sentAt),
      ...tokens,
      ...('error' in outcome
        ? { ok: false, failure: outcome.error.failure, errorCode: outcome.error.code }
        : { ok: true }),
    };
    metaLog.record(meta);
    if ('value' in outcome) return { value: outcome.value, meta };
    if (!RETRYABLE.has(outcome.error.code) || attempt > config.maxRetries) throw outcome.error;
  }
  throw new LlmError('UNKNOWN');
}
