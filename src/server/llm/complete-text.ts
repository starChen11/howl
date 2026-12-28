import type { Task } from './prompts/local';
import OpenAI from 'openai';

import type { SeatId } from '@shared/domain';

import type { LlmConfig } from './config';
import type { CallMetaPhase, CallMetaSink } from './meta';
import { logGame } from '../diagnostics';
import { usageMetaLog } from './usage';
import { DEEPSEEK_BASE_URL, LlmError, RETRYABLE, mapError } from './client';

export type TextMessage = { role: 'system' | 'user'; content: string };

export interface CompleteTextContext {
  task?: Task;
  gameId: string;
  seat: number;
  seq?: number;
  day?: number;
  phase?: CallMetaPhase;
  signal?: AbortSignal;
  metaLog?: CallMetaSink;
  fetchImpl?: typeof fetch;
}

export type CompleteTextFn = (
  config: LlmConfig,
  messages: TextMessage[],
  context: CompleteTextContext,
) => Promise<string>;

/**
 * 赛后复盘用的纯文本调用（不参与对局决策，不写事件流）。
 *
 * 与 `decide` 相同的 AI-2 / AI-3 / AI-7 纪律：参数来自 config、超时与重试来自 config、
 * 每次尝试都记 CallMeta；空正文按 INVALID_OUTPUT 失败，不静默变成空字符串。
 */
export async function completeText(
  config: LlmConfig,
  messages: TextMessage[],
  context: CompleteTextContext,
): Promise<string> {
  const client =
    config.local ??
    new OpenAI({
      apiKey: config.apiKey,
      baseURL: DEEPSEEK_BASE_URL,
      ...(context.fetchImpl === undefined ? {} : { fetch: context.fetchImpl }),
      maxRetries: 0,
    });
  const metaLog = context.metaLog ?? usageMetaLog;
  const baseContext = {
    gameId: context.gameId,
    seat: context.seat as SeatId,
    seq: context.seq ?? 0,
    day: context.day ?? 0,
    phase: context.phase ?? ('POSTMORTEM' as const),
  };
  if (!config.studio) logGame(context.gameId, 'llm-prompt', { ...baseContext, messages });

  let lastError: LlmError | undefined;
  // 与 `decide` 一致：`timeoutMs` 是整轮总预算，重试只在剩余预算里发生。
  const deadlineAt = Date.now() + config.timeoutMs;
  for (let attempt = 1; attempt <= 1 + config.maxRetries; attempt += 1) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      lastError = new LlmError('TIMEOUT', '调用超时');
      break;
    }
    config.studio?.signal.throwIfAborted();
    config.studio?.beforeRequest();
    const startedAt = Date.now();
    const baseMeta = {
      ...baseContext,
      model: config.model,
      thinking: config.thinking,
      attempt,
    };
    try {
      const signal =
        context.signal === undefined
          ? AbortSignal.timeout(remainingMs)
          : AbortSignal.any([AbortSignal.timeout(remainingMs), context.signal]);
      const response =
        'run' in client
          ? await client.run({
              seat: context.seat,
              task: context.task ?? 'answer',
              system: messages[0]?.content ?? '',
              data: messages.slice(1).map((m) => m.content),
              signal,
            })
          : await client.chat.completions.create(
              {
                model: config.model,
                messages,
                temperature: config.temperature,
                ...(config.studio ? {} : { max_tokens: config.maxOutputTokens }),
              },
              { signal },
            );
      const usage = response.usage;
      const tokens = {
        latencyMs: Date.now() - startedAt,
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
        cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
      };
      const content =
        'content' in response
          ? response.content.trim()
          : (response.choices[0]?.message.content?.trim() ?? '');
      if (content === '') {
        lastError = new LlmError('INVALID_OUTPUT', '模型返回空正文');
        metaLog.record({ ...baseMeta, ...tokens, ok: false, errorCode: 'INVALID_OUTPUT' });
        continue;
      }
      metaLog.record({ ...baseMeta, ...tokens, ok: true });
      return content;
    } catch (error) {
      const mapped = mapError(error);
      lastError = mapped;
      metaLog.record({
        ...baseMeta,
        latencyMs: Date.now() - startedAt,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        ok: false,
        errorCode: mapped.code,
      });
      if (!RETRYABLE.has(mapped.code) || deadlineAt - Date.now() <= 0) break;
    }
  }
  throw lastError ?? new LlmError('UNKNOWN', '调用失败且没有错误信息');
}
