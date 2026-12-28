import { expect, test } from '@playwright/test';

import { finishGameByApi } from './helpers';
import { realTime } from './scheduling';

test.describe.configure(realTime);

/**
 * RFC-023 / F58（TEST-6）：赛后拷问主路径的浏览器冒烟。
 *
 * e2e 服务端不接真实模型；用 Playwright 路由拦截 `/postmortem` 返回确定性响应，
 * 只验证真实页面状态机「开始拷问 → 玩家提问 → AI 回合 → 投票 → 感想」可以走通。
 */

test.describe('赛后拷问（RFC-023）', () => {
  test('开始拷问 → 提问 → 自动轮到 AI → 投票 → 感想', async ({ page }) => {
    test.setTimeout(180_000);
    const gameId = await finishGameByApi(page, 13);

    const requests: string[] = [];
    await page.route('**/api/games/*/postmortem', async (route) => {
      const body = route.request().postDataJSON() as {
        kind: 'questions' | 'answer' | 'vote' | 'speech';
        seat: number;
      };
      requests.push(body.kind);
      if (body.kind === 'questions') {
        await route.fulfill({ json: { kind: 'questions', questions: [] } });
      } else if (body.kind === 'answer') {
        await route.fulfill({ json: { kind: 'answer', text: '我会说清楚。' } });
      } else if (body.kind === 'vote') {
        await route.fulfill({ json: { kind: 'vote', target: 2 } });
      } else {
        await route.fulfill({ json: { kind: 'speech', text: `AI 感想：${body.seat} 号` } });
      }
    });

    await page.goto(`/?game=${gameId}`);
    await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '开始拷问' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: '进入完整复盘' }).click();
    const filter = page.getByRole('button', { name: '视角 4号' });
    await filter.click();
    const current = page.locator('[data-replay-seq]:has([aria-pressed=true])');
    const seq = await current.getAttribute('data-replay-seq');
    const rows = page.locator('.replay-timeline__list');
    const pos = await rows.evaluate((el) => el.scrollTop);
    const quick = page.getByRole('button', { name: '开始拷问' });
    await quick.click();

    const panel = page.getByRole('region', { name: '赛后拷问' });
    await expect(panel).toBeVisible();
    await expect(page.locator('.postmortem')).toHaveCount(1);
    const selectedControl = panel.locator(':focus');
    await expect(selectedControl).toHaveCount(1);
    await expect(selectedControl).toBeInViewport({ ratio: 0.95 });
    await panel.getByRole('button', { name: /^2 号/ }).click();
    await panel.getByLabel('拷问内容').fill('你为什么投我？');
    await panel.getByRole('button', { name: '提问' }).click();
    const card = panel.getByRole('status', { name: '赛后发言' });
    await expect(card).toContainText('2 号');
    await expect(card.getByText('我会说清楚。')).toBeInViewport();
    const log = page
      .getByRole('region', { name: '复盘消息记录' })
      .getByRole('list', { name: '赛后拷问记录' });
    await expect(log.getByRole('listitem')).toHaveCount(1);
    await expect(log).toContainText('你为什么投我？');
    await expect(log).toContainText('我会说清楚。');
    // 子项自身有高度仍可能被零高的滚动容器裁掉，必须验证列表和实际可读区域。
    await expect(log).toBeVisible();
    await log.scrollIntoViewIfNeeded();
    await expect(log.getByText('我会说清楚。')).toBeInViewport();

    expect(requests).toEqual(['answer']);
    const collapse = page.getByRole('button', { name: '收起赛后拷问' });
    await collapse.click();
    await expect(page.getByRole('button', { name: '继续拷问' })).toBeFocused();
    await expect(log).toBeVisible();
    const menu = page.getByRole('button', { name: '赛后拷问', exact: true });
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 360, height: 720 },
    ]) {
      await page.setViewportSize(viewport);
      await menu.focus();
      const top = await page.evaluate(() => scrollY);
      await page.keyboard.press('Enter');
      await expect(page.locator('.postmortem')).toHaveCount(1);
      await expect(selectedControl).toBeInViewport({ ratio: 0.95 });
      await expect(selectedControl).toBeEnabled();
      await expect(card.getByText('我会说清楚。')).toBeInViewport();
      await expect(log).toBeVisible();
      await expect(log.getByRole('listitem')).toHaveCount(1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await collapse.click();
      await expect(menu).toBeFocused();
      expect(Math.abs((await page.evaluate(() => scrollY)) - top)).toBeLessThan(2);
      await expect(filter).toHaveAttribute('aria-pressed', 'true');
      await expect(current).toHaveAttribute('data-replay-seq', seq ?? '');
      expect(requests).toEqual(['answer']);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await rows.evaluate((el) => el.scrollTop)).toBe(pos);
    await menu.click();
    await panel.getByRole('button', { name: '结束我的拷问' }).click();
    await expect(panel.getByRole('heading', { name: '投票：本局最大责任人' })).toBeVisible({
      timeout: 20_000,
    });
    await panel.getByRole('button', { name: /^投 2 号/ }).click();
    await expect(panel.getByText('AI 感想：2 号')).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByRole('heading', { name: /最大责任人：2 号/ })).toBeVisible();
  });
});
