import type { DegradationReason } from '@shared/degradation';
import type { AgentDecision } from '../orchestrator';
import type { CallFailure } from '../llm/meta';

export type FailureReason = Extract<
  DegradationReason,
  'model-error' | 'empty-content' | 'invalid-format' | 'unknown' | 'timeout'
>;

const reasons: Record<CallFailure, FailureReason> = {
  TIMEOUT: 'timeout',
  EMPTY_CONTENT: 'empty-content',
  PARSE_ERROR: 'invalid-format',
  SCHEMA_ERROR: 'invalid-format',
  SERVER_ERROR: 'model-error',
  NETWORK: 'model-error',
  RATE_LIMITED: 'model-error',
  BAD_REQUEST: 'unknown',
  ABORTED: 'unknown',
  UNKNOWN: 'unknown',
};

// 失败不虚构动作或理由。编排层负责在原时限内应用规则默认值。
export function failedDecision(
  failure: CallFailure,
  deadlineAt: number,
  mappingRejected: boolean,
): AgentDecision {
  return {
    action: undefined,
    degraded: true,
    ...(failure === 'TIMEOUT'
      ? { timedOut: true, deadlineAt }
      : { failureReason: reasons[failure] }),
    ...(mappingRejected ? { mappingRejected: true } : {}),
  };
}

export function cancelledDecision(mappingRejected: boolean): AgentDecision {
  return {
    action: undefined,
    cancelled: true,
    ...(mappingRejected ? { mappingRejected: true } : {}),
  };
}

// 已落实的最后一次请求失败优先于较早的映射或引擎拒绝，后者仍单独记在 flags。
export function finalFailureReason(decision: AgentDecision, rejected: boolean): DegradationReason {
  if (decision.timedOut) return 'timeout';
  if (decision.failureReason) return decision.failureReason;
  return rejected || decision.mappingRejected ? 'retry-fallback' : 'model-error';
}
