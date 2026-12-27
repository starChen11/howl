import type { ReplaySnapshot } from '@shared/replay';

function formatUsageText(usage: NonNullable<ReplaySnapshot['usage']>): string {
  const { calls, inputTokens, outputTokens, cachedTokens } = usage;
  const head = `模型调用 ${calls} 次，输入 ${inputTokens} / 输出 ${outputTokens}`;
  return `${head} / 缓存命中 ${cachedTokens} tokens`;
}

/**
 * 终局谢幕与复盘顶栏共享的记录、降级与三类 token 用量摘要（RFC-014 AC-8）。
 *
 * 只读取已有 `ReplaySnapshot` 字段，不发起额外请求，绝不渲染内部诊断字段。
 */
export function ReplayUsage({
  snapshot,
}: {
  snapshot: Pick<ReplaySnapshot, 'timeline' | 'degraded' | 'usage'>;
}) {
  const usage = snapshot.usage;
  return (
    <>
      <span className="replay__usage">
        共 {snapshot.timeline.length} 条记录 · 降级 {snapshot.degraded.length} 次
      </span>
      {usage === undefined || usage.calls === 0 ? null : (
        <span className="replay__usage">{formatUsageText(usage)}</span>
      )}
    </>
  );
}
