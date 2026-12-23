import { CallMetaLog, type CallMeta, type CallMetaSink } from './meta';

/** 沿用费用汇总的四个字段。逐次记录仅留在服务端（RFC-006 §2.5）。 */
export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface UsageDetails extends UsageTotals {
  /** 各字段未返回有效用量的请求数，汇总只累加已知值。 */
  missing: Omit<UsageTotals, 'calls'>;
}

const logs = new Map<string, CallMetaLog>();
const active = new Set<{ gameId: string; controller: AbortController }>();

/** 只撤销释放时仍在运行的调用。同局稍后由玩家主动发起的赛后请求有自己的生命周期。 */
export async function withUsageScope<T>(
  gameId: string,
  signal: AbortSignal | undefined,
  run: (activeSignal: AbortSignal, sink: CallMetaSink) => Promise<T>,
) {
  const request = { gameId, controller: new AbortController() };
  active.add(request);
  const release = request.controller.signal;
  try {
    return await run(signal ? AbortSignal.any([release, signal]) : release, {
      record(meta) {
        if (active.has(request)) recordUsage(gameId, meta);
      },
    });
  } finally {
    active.delete(request);
  }
}

export function recordUsage(gameId: string, meta: CallMeta): void {
  if (gameId !== meta.gameId) throw new Error('调用记录的对局编号不一致');
  const log = logs.get(gameId) ?? new CallMetaLog();
  log.record(meta);
  logs.set(gameId, log);
}

export function callsOf(gameId: string): readonly CallMeta[] {
  return logs.get(gameId)?.all() ?? [];
}

/** 终局快照与诊断读取同一份记录，失败与重试也按实际请求计次。 */
export function usageDetailsOf(gameId: string): UsageDetails {
  const calls = callsOf(gameId);
  const details: UsageDetails = {
    calls: calls.length,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    missing: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
  };
  for (const call of calls) {
    for (const field of ['inputTokens', 'outputTokens', 'cachedTokens'] as const) {
      const value = call[field];
      if (value === null) details.missing[field] += 1;
      else details[field] += value;
    }
  }
  return details;
}

export function usageOf(gameId: string): UsageTotals {
  const { calls, inputTokens, outputTokens, cachedTokens } = usageDetailsOf(gameId);
  return { calls, inputTokens, outputTokens, cachedTokens };
}

/** 对局释放时按局清空。测试或批量对局启动前可清空进程内全部统计。 */
export function resetUsage(gameId?: string): void {
  for (const request of active) {
    if (gameId !== undefined && request.gameId !== gameId) continue;
    active.delete(request);
    request.controller.abort();
  }
  if (gameId === undefined) logs.clear();
  else logs.delete(gameId);
}

/** 供对局与赛后调用共用，size 仍为有记录的对局数。 */
export const usageMetaLog = {
  record(meta: CallMeta): void {
    recordUsage(meta.gameId, meta);
  },
  get size(): number {
    return logs.size;
  },
};
