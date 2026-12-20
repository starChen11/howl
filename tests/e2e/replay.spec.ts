import { expect, test } from '@playwright/test';

import { finishGameByApi } from './helpers';

/**
 * RFC-034 AC-1 / AC-2 / AC-3 / AC-4 / AC-10：
 * 终局 9 人翻牌谢幕、双栏复盘首屏、视角节点追踪与 1280×800 / 360×720 响应式零横滚。
 */

test.describe('RFC-034 终局谢幕与双栏复盘（AC-1 / AC-2 / AC-10）', () => {
  test('1280×800 与 360×720 展示 9 人翻牌谢幕与双栏复盘，无横向滚动且视角不改时间线', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const gameId = await finishGameByApi(page, 13);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/?game=${gameId}`);
    await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 30_000 });

    // AC-1：终局先展示 9 人翻牌谢幕板，无横向溢出
    const curtain = page.getByRole('region', { name: '终局翻牌谢幕' });
    await expect(curtain).toBeVisible();
    await expect(curtain.locator('.curtain__card')).toHaveCount(9);
    const curtainOverflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(curtainOverflowDesktop).toBeLessThanOrEqual(0);

    // 切到 360×720 验证谢幕视图无横滚
    await page.setViewportSize({ width: 360, height: 720 });
    const curtainOverflowMobile = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(curtainOverflowMobile).toBeLessThanOrEqual(0);

    // 点击「进入完整复盘」进入双栏主视图
    await page.setViewportSize({ width: 1280, height: 800 });
    await curtain.getByRole('button', { name: '进入完整复盘' }).click();
    await expect(curtain).toHaveCount(0);

    // AC-2：无需开抽屉即可见全员身份总览、时间线与「嘴上发言 vs 内心 OS」对照
    await expect(page.getByRole('region', { name: '全员身份总览' })).toBeVisible();
    await expect(page.getByRole('region', { name: '复盘时间线' })).toBeVisible();
    await expect(page.getByRole('region', { name: '发言与内心 OS 对照' })).toBeVisible();

    // AC-3：切换视角前后 [data-replay-seq] 数量与文本完全不变
    const readTimeline = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-replay-seq]')).map((el) => ({
          seq: el.getAttribute('data-replay-seq'),
          text: el.textContent,
        })),
      );
    const before = await readTimeline();
    expect(before.length).toBeGreaterThan(0);

    const seat2Btn = page.getByRole('button', { name: '视角 2号' });
    await seat2Btn.click();
    await expect(seat2Btn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: '席位视角' })).toBeVisible({ timeout: 10_000 });
    const after = await readTimeline();
    expect(after).toEqual(before);

    // 1280×800 与 360×720 双视口复盘主视图均无横向滚动
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 360, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${vp.width}px 复盘页出现横向滚动`).toBeLessThanOrEqual(0);
    }

    // 手机端可切换至「发言与内心 OS」栏目查看对照卡
    await page.getByRole('tab', { name: '发言与内心 OS' }).click();
    await expect(page.getByRole('region', { name: '发言与内心 OS 对照' })).toBeVisible();
  });
});
