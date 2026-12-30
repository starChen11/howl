import { CHARACTER_IDS } from './characters';
import type { StudioModel } from './studio';

/** 官方 agy 把思考档位附在名称后面。账号、调用渠道和思考强度均不构成新模型。 */
export function modelName(item: StudioModel, deepseek: string | null) {
  if (item === 'deepseek') return deepseek ?? 'DeepSeek';
  if (item.provider === 'agy') return item.model.replace(/-(low|medium|high|xhigh)$/i, '');
  return item.model;
}

export function uniqueModels(models: StudioModel[], deepseek: string | null) {
  return new Set(models.map((m) => modelName(m, deepseek).trim().toLowerCase())).size;
}

/** 先交替选择本机模型。同款优先低档。只有本机型号不足时才把单独计费的 API 加入候选阵容。 */
export function recommendCast(models: StudioModel[], deepseek: string | null) {
  const chosen: number[] = [];
  const seen = new Set<string>();
  const local = (provider: 'codex' | 'agy') => {
    const candidates = new Map<string, number>();
    for (const [i, m] of models.entries()) {
      if (m === 'deepseek' || m.provider !== provider) continue;
      const key = modelName(m, deepseek).toLowerCase();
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
    const id = modelName(m, deepseek).trim().toLowerCase();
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
