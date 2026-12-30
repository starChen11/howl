import { expect, it } from 'vitest';
import { modelName, recommendCast, uniqueModels } from '@shared/studio-cast';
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
