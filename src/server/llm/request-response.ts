import { _iterSSEMessages } from 'openai/core/streaming';

import { tokenCount, type CallMeta } from './meta';
import { httpError, LlmError } from './request-error';
import { extractSpeechIncrement } from './speech-increment';

export type Tokens = Pick<CallMeta, 'inputTokens' | 'outputTokens' | 'cachedTokens'>;

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

/** 用量可分包、部分缺失或随后断流。保留各项最后一次实测值，包括 0。 */
export function collectUsage(tokens: Tokens, body: unknown): void {
  const usage = record(record(body)?.usage);
  if (!usage) return;
  tokens.inputTokens = tokenCount(usage.prompt_tokens) ?? tokens.inputTokens;
  tokens.outputTokens = tokenCount(usage.completion_tokens) ?? tokens.outputTokens;
  tokens.cachedTokens =
    tokenCount(record(usage.prompt_tokens_details)?.cached_tokens) ??
    tokenCount(usage.prompt_cache_hit_tokens) ??
    tokens.cachedTokens;
}

function readContent(raw: string, tokens: Tokens, stream: boolean, event?: string | null): string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new LlmError('PARSE_ERROR');
  }
  collectUsage(tokens, value);
  const body = record(value);
  if (!body) throw new LlmError('SCHEMA_ERROR');
  if (body.error != null || event === 'error') {
    const error = record(body.error);
    throw httpError(error?.status ?? body.status ?? error?.code);
  }
  if (body.choices === undefined && body.usage) return '';
  if (!Array.isArray(body.choices)) throw new LlmError('SCHEMA_ERROR');
  if (body.choices.length === 0) return '';
  const choice = record(body.choices[0]);
  const message = record(stream ? choice?.delta : choice?.message);
  if (!message) throw new LlmError('SCHEMA_ERROR');
  if (message.content == null) return '';
  if (typeof message.content !== 'string') throw new LlmError('SCHEMA_ERROR');
  return message.content;
}

export async function readResponse(
  response: Response,
  tokens: Tokens,
  controller: AbortController,
  onDelta: ((text: string) => void) | undefined,
): Promise<string> {
  if (!onDelta) {
    const raw = await response.text();
    return raw.trim() ? readContent(raw, tokens, false) : '';
  }

  // SDK 的高层迭代器会吞掉 [DONE] 和部分中断。复用同一 SSE 解码器，
  // 在结束标记到达前，即使增量已拼出合法决策，也不能交付。
  if (!response.body) return '';
  const tracker = { emitted: 0 };
  let content = '';
  let received = false;
  for await (const event of _iterSSEMessages(response, controller)) {
    if (event.data === '[DONE]') return content;
    received = true;
    const piece = readContent(event.data, tokens, true, event.event);
    if (!piece) continue;
    content += piece;
    const addition = extractSpeechIncrement(content, tracker);
    if (addition) onDelta(addition);
  }
  if (received) throw new LlmError('NETWORK');
  return '';
}
