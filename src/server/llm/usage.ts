import type { StudioUsage } from '@shared/studio';
import type { CallMeta } from './meta';

/**
 * 按对局聚合调用元数据（RFC-014 §2.1 / NFR-13）。
 *
 * 复盘要展示「这一局花了多少 token」。数据来自 RFC-006 的 `CallMeta`，按 `gameId` 聚合。
 *
 * 用一个进程级累加器：它只增不减、进程重启即清零——复盘用量本来就是运行时统计，
 * 不是对局状态的一部分（所以不进 `MetaStore`）。
 */

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

const totals = new Map<string, UsageTotals>();

// 只进入制作端片库，不进入比赛、回放席位或任何视角的投影。
const customUsage = new Map<string, Map<string, StudioUsage>>();
/** 续录时只接续这一局已落盘的统计，不把重放计入调用。 */
export function restoreStudioUsage(id: string, rows: StudioUsage[]) {
  if (customUsage.has(id)) throw new Error('已有同局录制');
  customUsage.set(id, new Map(rows.map((row) => [row.channel + '\n' + row.model, { ...row }])));
}
export function studioUsageOf(id: string) {
  return Array.from(customUsage.get(id)?.values() ?? [], (row) => ({ ...row }));
}

export function recordUsage(gameId: string, meta: CallMeta): void {
  if (meta.channel) {
    const table = customUsage.get(gameId) ?? new Map<string, StudioUsage>();
    const id = meta.channel + '\n' + meta.model;
    const entry = table.get(id) ?? {
      channel: meta.channel,
      model: meta.model,
      ...(meta.effort ? { effort: meta.effort } : {}),
      calls: 0,
      failed: 0,
      missing: 0,
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
    };
    entry.calls++;
    if (meta.returnedModel) entry.returnedModel = meta.returnedModel;
    if (!meta.ok) entry.failed++;
    if (meta.usageMissing) entry.missing++;
    entry.latencyMs += Math.max(0, meta.latencyMs);
    entry.inputTokens += meta.inputTokens;
    entry.outputTokens += meta.outputTokens;
    entry.cachedTokens += meta.cachedTokens;
    table.set(id, entry);
    customUsage.set(gameId, table);
  }
  const current = totals.get(gameId) ?? {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
  };

  totals.set(gameId, {
    calls: current.calls + 1,
    inputTokens: current.inputTokens + meta.inputTokens,
    outputTokens: current.outputTokens + meta.outputTokens,
    cachedTokens: current.cachedTokens + meta.cachedTokens,
  });
}

export function usageOf(gameId: string): UsageTotals {
  return totals.get(gameId) ?? { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
}

export function releaseUsage(gameId: string): void {
  totals.delete(gameId);
  customUsage.delete(gameId);
}

/** 测试用：清空统计。 */
export function resetUsage(): void {
  totals.clear();
  customUsage.clear();
}

/**
 * 供 `decide()` 用的元数据 sink。
 *
 * 它记录**每一次调用**（包括失败与重试），这样复盘的「调用次数」与真实调用一致——
 * 只在成功时记账会少算失败的那次重试。
 */
export const usageMetaLog = {
  record(meta: CallMeta): void {
    recordUsage(meta.gameId, meta);
  },
  get size(): number {
    return totals.size;
  },
};
