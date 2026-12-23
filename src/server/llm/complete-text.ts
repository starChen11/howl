import type { SeatId } from '@shared/domain';

import type { LlmConfig } from './config';
import type { CallMetaPhase, CallMetaSink } from './meta';
import { logGame } from '../diagnostics';
import { DEEPSEEK_BASE_URL } from './client';
import { runRequest } from './request';

export type TextMessage = { role: 'system' | 'user'; content: string };

export interface CompleteTextContext {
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
  const deadlineAt = Date.now() + config.timeoutMs;
  const baseContext = {
    gameId: context.gameId,
    seat: context.seat as SeatId,
    seq: context.seq ?? 0,
    day: context.day ?? 0,
    phase: context.phase ?? ('POSTMORTEM' as const),
  };
  logGame(context.gameId, 'llm-prompt', { ...baseContext, messages });

  const { value } = await runRequest({
    config,
    baseURL: DEEPSEEK_BASE_URL,
    fetchImpl: context.fetchImpl,
    metaLog: context.metaLog,
    context: baseContext,
    deadlineAt,
    signal: context.signal,
    messages,
    maxTokens: () => config.maxOutputTokens,
    parse: (content) => content.trim(),
  });
  return value;
}
