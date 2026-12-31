import { CHARACTER_IDS } from './characters';
import type { StudioModel } from './studio';

/** 只格式化观众看到的版本号。模型请求、响应核对和去重始终保留渠道原始 ID。 */
export function studioModelLabel(id: string) {
  return id.replace(
    /((?:^|\/)(?:glm-|claude-opus-|kimi-k|deepseek-v|doubao-seed-)\d{1,2})-(\d{1,2})(?=-|$)/iu,
    '$1.$2',
  );
}

/** 官方 agy 把思考档位附在名称后面。账号、调用渠道和思考强度均不构成新模型。 */
export function modelName(item: StudioModel, deepseek: string | null) {
  if (item === 'deepseek') return deepseek ?? 'DeepSeek';
  if (item.provider === 'agy') return item.model.replace(/-(low|medium|high|xhigh)$/i, '');
  return item.model;
}

export function modelIdentity(item: StudioModel, deepseek: string | null) {
  return modelName(item, deepseek).trim().toLowerCase().replace(/^.*\//, '');
}

export function uniqueModels(models: StudioModel[], deepseek: string | null) {
  return new Set(models.map((m) => modelIdentity(m, deepseek))).size;
}

/** 仅在主动选择自定义阵容时按配置顺序取九款，不因本机型号不足自动启用付费渠道。 */
export function configuredCast(models: StudioModel[]) {
  const seen = new Set<string>();
  const selected: number[] = [];
  for (const [i, m] of models.entries()) {
    if (m === 'deepseek' || m.provider !== 'openai') continue;
    const id = modelIdentity(m, null);
    if (!seen.has(id)) {
      seen.add(id);
      selected.push(i);
    }
    if (selected.length === CHARACTER_IDS.length) break;
  }
  return selected;
}

/** 先交替选择本机模型。同款优先低档。只有本机型号不足时才把单独计费的 API 加入候选阵容。 */
export function recommendCast(models: StudioModel[], deepseek: string | null) {
  const chosen: number[] = [];
  const seen = new Set<string>();
  const local = (provider: 'codex' | 'agy') => {
    const candidates = new Map<string, number>();
    for (const [i, m] of models.entries()) {
      if (m === 'deepseek' || m.provider !== provider) continue;
      const key = modelIdentity(m, deepseek);
      if (!candidates.has(key) || m.effort === 'low') candidates.set(key, i);
    }
    return [...candidates.values()];
  };
  const a = local('codex'),
    b = local('agy');
  const add = (idx?: number) => {
    if (idx === undefined || chosen.length === CHARACTER_IDS.length) return;
    const m = models[idx];
    if (!m) return;
    const id = modelIdentity(m, deepseek);
    if (!seen.has(id)) {
      seen.add(id);
      chosen.push(idx);
    }
  };
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    add(a[i]);
    add(b[i]);
  }
  if (deepseek) add(models.indexOf('deepseek'));
  return chosen;
}
