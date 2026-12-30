import type { OpenAISelection } from '@shared/studio';
import type { SeatId } from '@shared/domain';
import type { ProjectedPhase } from '@shared/project';

/**
 * 每次模型调用的元数据（RFC-006 §2.5）。
 *
 * **不记录对话全文**：日志会膨胀，而且提示里含整局的公开发言——那是玩家内容。
 * 复盘需要的是「这次调用花了多久、几次、成没成」，不是聊天记录。
 */
export type CallMetaPhase = ProjectedPhase | 'POSTMORTEM';

export interface CallMeta {
  gameId: string;
  seat: SeatId;
  seq: number;
  day: number;
  /** 观察者视角的阶段（夜间折成 `'NIGHT'`，见 RFC-007 的 C-28）；赛后调用用 `'POSTMORTEM'`。 */
  phase: CallMetaPhase;
  model: string;
  channel?: string;
  effort?: OpenAISelection['effort'];
  returnedModel?: string;
  usageMissing?: boolean;
  thinking: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  attempt: number;
  ok: boolean;
  errorCode?: string;
}

/** 元数据记录口：生产接 `usageMetaLog`，测试可接 `CallMetaLog`。 */
export interface CallMetaSink {
  record(meta: CallMeta): void;
}

/** 收集与导出元数据。默认只留在内存；落盘形态由 RFC-008 决定（本 RFC 的实现者选择）。 */
export class CallMetaLog implements CallMetaSink {
  private readonly entries: CallMeta[] = [];

  record(meta: CallMeta): void {
    this.entries.push(meta);
  }

  all(): readonly CallMeta[] {
    return [...this.entries];
  }

  get size(): number {
    return this.entries.length;
  }
}

type Counts = {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
};

const validCount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
/** 上游缺报用量与实际 0 token 分开记录。不转发请求、响应或思维链。 */
export function tokenStats(usage?: Counts) {
  const input = usage?.prompt_tokens;
  const output = usage?.completion_tokens;
  const cached = usage?.prompt_tokens_details?.cached_tokens;
  return {
    inputTokens: validCount(input) ? input : 0,
    outputTokens: validCount(output) ? output : 0,
    cachedTokens: validCount(cached) ? cached : 0,
    ...(!validCount(input) || !validCount(output) ? { usageMissing: true } : {}),
  };
}
