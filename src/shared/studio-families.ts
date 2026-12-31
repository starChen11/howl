import { CHARACTER_IDS, CHARACTERS, type CharacterId } from './characters';
import type { StudioActor, StudioRequest } from './studio';

/** 节目选角与模型路由分离。只在九个不同家族齐备时使用这套已定选的美术与表演。 */
export const FAMILY_IDS = [
  'gpt',
  'claude',
  'gemini',
  'deepseek',
  'grok',
  'kimi',
  'glm',
  'qwen',
  'seed',
] as const;
export type Family = (typeof FAMILY_IDS)[number];
export const FAMILIES = {
  gpt: { name: 'GPT', tag: '白龙', color: '#7060a4', pattern: /^gpt-/i },
  claude: { name: 'OPUS', tag: '书卷大小姐', color: '#b45428', pattern: /^claude-opus-/i },
  gemini: { name: 'GEMINI', tag: '双子猫', color: '#6844cf', pattern: /^gemini-/i },
  deepseek: { name: 'DeepSeek', tag: '蓝鲸', color: '#205eac', pattern: /^deepseek-/i },
  grok: { name: 'Grok', tag: '巨斧小恶魔', color: '#9d2844', pattern: /^grok-/i },
  kimi: { name: 'KIMI', tag: '月下读者', color: '#485385', pattern: /^kimi-/i },
  glm: { name: 'GLM', tag: '黑狐', color: '#34424f', pattern: /^glm-/i },
  qwen: { name: 'QWEN', tag: '折扇千金', color: '#5558b5', pattern: /^qwen[0-9.-]/i },
  seed: { name: 'DOUBAO', tag: '豆包头套', color: '#086e95', pattern: /^(?:doubao-)?seed-/i },
} as const;

export function familyOf(model: string) {
  const id = model.slice(model.lastIndexOf('/') + 1);
  return FAMILY_IDS.find((k) => FAMILIES[k].pattern.test(id));
}

export type FamilyMap = Record<CharacterId, Family>;
/** 九家定选阵容里型号本身就是角色。只识别本视角已经公开的绑定。 */
export function publicFamilyLineup(cast: StudioActor[]) {
  return (
    cast.length === FAMILY_IDS.length &&
    cast.every(
      (a) => a.family && a.family !== 'hidden' && a.model && familyOf(a.model) === a.family,
    ) &&
    new Set(cast.map((a) => a.family)).size === FAMILY_IDS.length
  );
}
export function familyMap(source: StudioRequest['source']): FamilyMap | undefined {
  if (source.kind !== 'models') return;
  const map: Partial<FamilyMap> = {};
  for (const id of CHARACTER_IDS) {
    const model = source.cast[id];
    if (model === 'deepseek' || model.provider !== 'openai') return;
    const family = familyOf(model.model);
    if (!family || Object.values(map).includes(family)) return;
    map[id] = family;
  }
  return map as FamilyMap;
}

export function studioName(a: StudioActor) {
  if (a.family === 'hidden') return '未知选手';
  return a.family ? FAMILIES[a.family].name : CHARACTERS[a.character].name;
}
