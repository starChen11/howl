import OpenAI from 'openai';

import { callErrorCode, safeFailure, type CallFailure } from './meta';

const MESSAGES: Record<CallFailure, string> = {
  TIMEOUT: '调用超时',
  ABORTED: '调用被取消',
  NETWORK: '网络连接失败',
  RATE_LIMITED: '模型服务限流',
  SERVER_ERROR: '模型服务故障',
  BAD_REQUEST: '模型请求被拒绝',
  EMPTY_CONTENT: '模型返回空正文',
  PARSE_ERROR: '模型响应无法解析',
  SCHEMA_ERROR: '模型输出不符合契约',
  UNKNOWN: '模型调用失败，原因未知',
};

/** 只从固定类别构造错误，不挂原始 cause、响应或消息。 */
export class LlmError extends Error {
  readonly failure: CallFailure;
  readonly code;

  constructor(failure: CallFailure) {
    const safe = safeFailure(failure);
    super(MESSAGES[safe]);
    this.name = 'LlmError';
    this.failure = safe;
    this.code = callErrorCode(safe);
  }
}

export const RETRYABLE = new Set(['NETWORK', 'RATE_LIMITED', 'SERVER_ERROR', 'INVALID_OUTPUT']);

export function httpError(status: unknown): LlmError {
  if (status === 429) return new LlmError('RATE_LIMITED');
  if (status === 408) return new LlmError('TIMEOUT');
  if (typeof status === 'number' && status >= 500 && status < 600)
    return new LlmError('SERVER_ERROR');
  if (typeof status === 'number' && status >= 400 && status < 500)
    return new LlmError('BAD_REQUEST');
  return new LlmError('UNKNOWN');
}

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_SOCKET',
]);

/** SDK 把任意 fetch 异常包装成连接错误，需依据原始类型和传输错误码区分。 */
export function mapError(error: unknown): LlmError {
  if (error instanceof LlmError) return new LlmError(error.failure);
  if (error instanceof OpenAI.APIUserAbortError) {
    return new LlmError(
      error.cause instanceof Error && error.cause.name === 'TimeoutError' ? 'TIMEOUT' : 'ABORTED',
    );
  }
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new LlmError(
      error.cause instanceof Error && error.cause.name === 'AbortError' ? 'ABORTED' : 'TIMEOUT',
    );
  }
  if (error instanceof OpenAI.APIConnectionError) {
    if (error.cause === undefined) return new LlmError('NETWORK');
    error = error.cause;
  }
  if (error instanceof OpenAI.APIError) return httpError(error.status);
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return new LlmError('TIMEOUT');
    if (error.name === 'AbortError') return new LlmError('ABORTED');
    for (const source of [error, error.cause]) {
      if (
        typeof source !== 'object' ||
        !source ||
        !('code' in source) ||
        typeof source.code !== 'string'
      )
        continue;
      if (TIMEOUT_CODES.has(source.code)) return new LlmError('TIMEOUT');
      if (NETWORK_CODES.has(source.code)) return new LlmError('NETWORK');
    }
    // Node fetch 在建连失败或响应中途断开时可能只提供这两个固定消息。
    if (
      error instanceof TypeError &&
      (error.message === 'fetch failed' || error.message === 'terminated')
    ) {
      return new LlmError('NETWORK');
    }
  }
  return new LlmError('UNKNOWN');
}
