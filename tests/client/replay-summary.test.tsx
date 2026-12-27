import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReplayUsage } from '@client/components/ReplayUsage';
import { ReplayPage } from '@client/pages/ReplayPage';
import type { ReplaySnapshot } from '@shared/replay';
import { snapshot as baseSnapshot } from '../fixtures/replay-view';

/**
 * RFC-014 AC-8：谢幕与复盘共享用量（调用、输入、输出、缓存命中）与降级次数展示，
 * 覆盖缓存为零、用量不存在、调用为零、重选/重试后计数一致，且不泄内部字段、不额外请求。
 */

afterEach(cleanup);

function makeSnapshot(overrides: Partial<ReplaySnapshot> = {}): ReplaySnapshot {
  return {
    ...baseSnapshot,
    degraded: [],
    ...overrides,
  };
}

describe('RFC-014 AC-8 · 谢幕与复盘共享三类用量与降级次数', () => {
  it('谢幕与复盘共用同一组调用数、三类 token（含缓存命中）与降级次数，切换不额外请求', async () => {
    const user = userEvent.setup();
    const loadPerspective = vi.fn(async () => null);
    const data = makeSnapshot({
      degraded: [3],
      usage: { calls: 12, inputTokens: 3400, outputTokens: 900, cachedTokens: 640 },
    });

    render(
      <ReplayPage
        snapshot={data}
        onRestart={() => undefined}
        loadPerspective={loadPerspective}
        initialCurtainOpen
      />,
    );

    const status = screen.getByRole('status');
    const expectedUsage = '模型调用 12 次，输入 3400 / 输出 900 / 缓存命中 640 tokens';
    expect(screen.getByRole('region', { name: '终局翻牌谢幕' })).toBeTruthy();
    expect(status.textContent).toContain('共 4 条记录 · 降级 1 次');
    expect(status.textContent).toContain(expectedUsage);

    await user.click(screen.getByRole('button', { name: '进入完整复盘' }));
    expect(screen.queryByRole('region', { name: '终局翻牌谢幕' })).toBeNull();
    expect(status.textContent).toContain('共 4 条记录 · 降级 1 次');
    expect(status.textContent).toContain(expectedUsage);

    await user.click(screen.getByRole('button', { name: '重看谢幕' }));
    expect(screen.getByRole('region', { name: '终局翻牌谢幕' })).toBeTruthy();
    expect(status.textContent).toContain(expectedUsage);
    expect(loadPerspective).not.toHaveBeenCalled();
  });

  it('缓存命中为零时仍明确展示缓存命中 0 tokens，不省略或隐藏该项', () => {
    const data = makeSnapshot({
      degraded: [],
      usage: { calls: 2, inputTokens: 1200, outputTokens: 280, cachedTokens: 0 },
    });

    render(<ReplayPage snapshot={data} onRestart={() => undefined} initialCurtainOpen />);

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('降级 0 次');
    expect(status.textContent).toContain('模型调用 2 次，输入 1200 / 输出 280 / 缓存命中 0 tokens');
  });

  it('失败重试后成功计 2 次调用与 0 次最终降级；三次最终补位后第四次成功仍记 3 次降级', () => {
    const retryRecovered = makeSnapshot({
      degraded: [],
      usage: { calls: 2, inputTokens: 800, outputTokens: 150, cachedTokens: 50 },
    });
    const { rerender } = render(<ReplayUsage snapshot={retryRecovered} />);
    const firstUsage = '模型调用 2 次，输入 800 / 输出 150 / 缓存命中 50 tokens';
    expect(screen.getByText(/降级 0 次/)).toBeTruthy();
    expect(screen.getByText(firstUsage)).toBeTruthy();

    const threeFallbacks = makeSnapshot({
      degraded: [4, 7, 10],
      usage: { calls: 5, inputTokens: 1500, outputTokens: 320, cachedTokens: 100 },
    });
    rerender(<ReplayUsage snapshot={threeFallbacks} />);
    const secondUsage = '模型调用 5 次，输入 1500 / 输出 320 / 缓存命中 100 tokens';
    expect(screen.getByText(/降级 3 次/)).toBeTruthy();
    expect(screen.getByText(secondUsage)).toBeTruthy();
  });

  it('旧快照用量不存在或脚本局调用为零时不显示模型用量，仍保留记录数与降级次数', () => {
    const { usage: _omitted, ...withoutUsage } = makeSnapshot({ degraded: [3] });
    void _omitted;
    const { rerender } = render(
      <ReplayPage snapshot={withoutUsage} onRestart={() => undefined} initialCurtainOpen />,
    );

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('共 4 条记录 · 降级 1 次');
    expect(within(status).queryByText(/模型调用/)).toBeNull();
    expect(within(status).queryByText(/缓存命中/)).toBeNull();

    const zeroCalls = makeSnapshot({
      degraded: [],
      usage: { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
    });
    rerender(
      <ReplayPage snapshot={zeroCalls} onRestart={() => undefined} initialCurtainOpen={false} />,
    );
    expect(status.textContent).toContain('共 4 条记录 · 降级 0 次');
    expect(within(status).queryByText(/模型调用/)).toBeNull();
  });

  it('用量全为零但 calls > 0 时按快照值展示，且绝不泄露附带的内部诊断字段', () => {
    const leakyUsage = {
      calls: 3,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      missing: { inputTokens: 3, outputTokens: 3, cachedTokens: 3 },
      model: 'INTERNAL_SECRET_MODEL',
      errorCode: 'INTERNAL_TIMEOUT_CODE',
      rawResponse: 'RAW_LLM_BODY_LEAK',
      latencyMs: 9876,
    } as unknown as NonNullable<ReplaySnapshot['usage']>;

    const data = makeSnapshot({ degraded: [3], usage: leakyUsage });

    const { container } = render(
      <ReplayPage snapshot={data} onRestart={() => undefined} initialCurtainOpen />,
    );

    const expectedZero = '模型调用 3 次，输入 0 / 输出 0 / 缓存命中 0 tokens';
    expect(screen.getByRole('status').textContent).toContain(expectedZero);
    const fullText = container.textContent ?? '';
    expect(fullText).not.toContain('INTERNAL_SECRET_MODEL');
    expect(fullText).not.toContain('INTERNAL_TIMEOUT_CODE');
    expect(fullText).not.toContain('RAW_LLM_BODY_LEAK');
    expect(fullText).not.toContain('missing');
    expect(fullText).not.toContain('9876');
    expect(fullText).not.toContain('HIDDEN_CHAIN_OF_THOUGHT_MUST_NOT_SHOW');
  });
});
