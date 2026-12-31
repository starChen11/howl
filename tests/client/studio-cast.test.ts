import { expect, it } from 'vitest';
import {
  configuredCast,
  modelName,
  modelIdentity,
  studioModelLabel,
  recommendCast,
  uniqueModels,
} from '@shared/studio-cast';
import type { StudioModel } from '@shared/studio';

it('一席一款，默认交替本机渠道，档位与别名渠道不计作对手，不自动补重复型号', () => {
  const options: StudioModel[] = [];
  for (let n = 1; n <= 5; n++) {
    for (const effort of ['high', 'low'] as const) {
      options.push({ provider: 'codex', model: 'gpt-' + n, effort });
      if (n !== 5) options.push({ provider: 'agy', model: 'gemini-' + n + '-' + effort, effort });
    }
  }
  options.push('deepseek');
  const selected = recommendCast(options, 'deepseek-flash').flatMap((i) => options[i] ?? []);
  expect(selected.map((m) => modelName(m, null))).toEqual([
    'gpt-1',
    'gemini-1',
    'gpt-2',
    'gemini-2',
    'gpt-3',
    'gemini-3',
    'gpt-4',
    'gemini-4',
    'gpt-5',
  ]);
  expect(selected.every((m) => m !== 'deepseek' && m.effort === 'low')).toBe(true);
  expect(uniqueModels(options, 'GPT-1')).toBe(9);
  const few = options.slice(0, -3);
  expect(recommendCast(few, null)).toHaveLength(8);
  expect(recommendCast([...few, 'deepseek'], 'deepseek-flash')).toHaveLength(9);
  expect(recommendCast([...few, 'deepseek'], 'gemini-1')).toHaveLength(8);
});

it('只有主动选择自定义阵容才按清单顺序选取。同一模型的渠道、前缀和思考强度均不增加人数', () => {
  const items: StudioModel[] = Array.from({ length: 10 }, (_, index) => ({
    provider: 'openai',
    channel: '服务' + index,
    model: index === 1 ? 'vendor/GPT-1' : 'gpt-' + (index || 1),
    route: index.toString().padStart(24, '0'),
    effort: index === 1 ? 'high' : 'low',
  }));
  expect(configuredCast(items)).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(recommendCast(items, null)).toEqual([]);
  expect(uniqueModels(items, null)).toBe(9);
});

it('观众看到小数点版本号，保留日期和档位后缀以及接口用的原始 ID', () => {
  const labels = [
    ['glm-5-4-261123', 'glm-5.4-261123'],
    ['claude-opus-5-6', 'claude-opus-5.6'],
    ['kimi-k3-2-flash-261221', 'kimi-k3.2-flash-261221'],
    ['deepseek-v4-1-flash-261214', 'deepseek-v4.1-flash-261214'],
    ['doubao-seed-2-1-pro-260915', 'doubao-seed-2.1-pro-260915'],
    ['vendor/Claude-Opus-5-10', 'vendor/Claude-Opus-5.10'],
  ] as const;
  for (const [id, display] of labels) {
    expect(studioModelLabel(id)).toBe(display);
    expect(studioModelLabel(display)).toBe(display);
    const item: StudioModel = {
      provider: 'openai',
      channel: '选角',
      route: '0'.repeat(24),
      model: id,
    };
    expect(modelName(item, null)).toBe(id);
    expect(modelIdentity(item, null)).toBe(id.toLowerCase().split('/').at(-1));
  }
  for (const id of [
    'glm-5-261123',
    'gpt-6.3-astra',
    'gemini-4-neon',
    'grok-4.7',
    'qwen4-max',
    'other-5-6',
    'custom-glm-5-4',
  ]) {
    expect(studioModelLabel(id)).toBe(id);
  }
});
