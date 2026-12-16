import { expect, test } from '@playwright/test';

import { finishGameByApi } from './helpers';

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

    await page.route('**/api/games/*/postmortem', async (route) => {
      const body = route.request().postDataJSON() as {
        kind: 'questions' | 'answer' | 'vote' | 'speech';
        seat: number;
      };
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
    await page.getByRole('button', { name: '开始拷问' }).click();

    const panel = page.getByRole('region', { name: '赛后拷问' });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /^2 号/ }).click();
    await panel.getByLabel('拷问内容').fill('你为什么投我？');
    await panel.getByRole('button', { name: '提问' }).click();
    // 嵌入式面板的问答历史在复盘消息记录里展示（CSS 隐藏面板内的重复列表）。
    await expect(
      page
        .getByRole('region', { name: '复盘消息记录' })
        .getByText('你为什么投我？（答：我会说清楚。）', { exact: true }),
    ).toBeVisible();

    await panel.getByRole('button', { name: '结束我的拷问' }).click();
    await expect(panel.getByRole('heading', { name: '投票：本局最大责任人' })).toBeVisible({
      timeout: 20_000,
    });
    await panel.getByRole('button', { name: /^投 2 号/ }).click();
    await expect(panel.getByText('AI 感想：2 号')).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByRole('heading', { name: /最大责任人：2 号/ })).toBeVisible();
  });
});
