import type { SeatId } from '@shared/domain';
import type { ProjectedPhase } from '@shared/project';

/** 记录调用时的观察者阶段，赛后文本单独归类（RFC-006 §2.5）。 */
export type CallMetaPhase = ProjectedPhase | 'POSTMORTEM';

/** 细分失败原因，保留调用方已有的错误码。 */
const ERROR_CODES = {
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  NETWORK: 'NETWORK',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVER_ERROR: 'SERVER_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  EMPTY_CONTENT: 'INVALID_OUTPUT',
  PARSE_ERROR: 'INVALID_OUTPUT',
  SCHEMA_ERROR: 'INVALID_OUTPUT',
  UNKNOWN: 'UNKNOWN',
} as const;
export type CallFailure = keyof typeof ERROR_CODES;

function isCallFailure(value: unknown): value is CallFailure {
  return typeof value === 'string' && Object.hasOwn(ERROR_CODES, value);
}

export function safeFailure(value: unknown): CallFailure {
  return isCallFailure(value) ? value : 'UNKNOWN';
}

export function callErrorCode(failure: unknown) {
  return ERROR_CODES[safeFailure(failure)];
}

/** 缺失或无效的用量统一记未知，实测 0 仍计入已知。 */
export function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export interface CallMeta {
  gameId: string;
  seat: SeatId;
  seq: number;
  day: number;
  phase: CallMetaPhase;
  model: string;
  thinking: boolean;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  /** 同一决策内第几次选动作，从 1 开始。旧记录和赛后调用可省略。 */
  selection?: number;
  /** 同一次调用内第几次请求，从 1 开始，重选时重新计数。 */
  attempt: number;
  ok: boolean;
  errorCode?: string;
  failure?: CallFailure;
}

/** 元数据记录口：生产接 `usageMetaLog`，测试可接 `CallMetaLog`。 */
export interface CallMetaSink {
  record(meta: CallMeta): void;
}

/** 显式取字段，避免把请求、响应或上游错误原文带入诊断。 */
function snapshot(meta: CallMeta): CallMeta {
  const entry: CallMeta = {
    gameId: meta.gameId,
    seat: meta.seat,
    seq: meta.seq,
    day: meta.day,
    phase: meta.phase,
    model: meta.model,
    thinking: meta.thinking,
    latencyMs: meta.latencyMs,
    inputTokens: tokenCount(meta.inputTokens),
    outputTokens: tokenCount(meta.outputTokens),
    cachedTokens: tokenCount(meta.cachedTokens),
    attempt: meta.attempt,
    ok: meta.ok,
  };
  if (meta.selection !== undefined && Number.isSafeInteger(meta.selection) && meta.selection > 0) {
    entry.selection = meta.selection;
  }
  if (!meta.ok && meta.failure !== undefined) {
    entry.failure = safeFailure(meta.failure);
    entry.errorCode = ERROR_CODES[entry.failure];
  } else if (!meta.ok && meta.errorCode !== undefined) {
    // 旧记录只有大类，不能从 INVALID_OUTPUT 猜测具体失败原因。
    entry.errorCode =
      meta.errorCode === 'INVALID_OUTPUT' ? 'INVALID_OUTPUT' : callErrorCode(meta.errorCode);
  }
  return entry;
}

export interface DecisionAttemptReport {
  selection: number;
  attempt: number;
  ok: boolean;
  failure?: string;
  errorCode?: string;
  model?: string;
  thinking?: boolean;
  latencyMs?: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
}

/** 已按 snapshot 白名单保存的请求。只导出按次核对所需的字段。 */
export function attemptReport(call: CallMeta): DecisionAttemptReport {
  const meta = snapshot(call);
  const report: DecisionAttemptReport = {
    selection: meta.selection ?? 1,
    attempt: Math.max(1, tokenCount(meta.attempt) ?? 1),
    ok: meta.ok === true,
    inputTokens: meta.inputTokens,
    outputTokens: meta.outputTokens,
    cachedTokens: meta.cachedTokens,
  };
  if (typeof meta.model === 'string' && meta.model.length > 0 && meta.model.length <= 80)
    report.model = meta.model;
  if (typeof meta.thinking === 'boolean') report.thinking = meta.thinking;
  if (Number.isFinite(meta.latencyMs) && meta.latencyMs >= 0) report.latencyMs = meta.latencyMs;
  if (!meta.ok) {
    report.failure = safeFailure(meta.failure ?? meta.errorCode);
    report.errorCode = meta.errorCode ?? callErrorCode(report.failure);
  }
  return report;
}

/** 仅在服务端内存保存脱敏记录，写入和读取均与调用方对象隔离。 */
export class CallMetaLog implements CallMetaSink {
  private readonly entries: CallMeta[] = [];

  record(meta: CallMeta): void {
    this.entries.push(snapshot(meta));
  }

  all(): readonly CallMeta[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  get size(): number {
    return this.entries.length;
  }
}
