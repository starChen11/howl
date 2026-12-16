import { expect, test } from '@playwright/test';

import { startFromHome, waitForMyTurn } from './helpers';

/**
 * RFC-025 AC10：Galgame 语音队列可推进，且播放期间不露出真人输入区。
 * 用真实 Chrome 的 speechSynthesis；不接 RFC-027 的 TTS sidecar。
 */
test('语音队列显示时输入区隐藏，点击推进后可回到真人输入', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.voice-stage')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('你的发言')).toHaveCount(0);

  // 逐句点击推进，直到当前队列清空（最多 30 句）。
  for (let i = 0; i < 30; i += 1) {
    if ((await page.locator('.voice-stage').count()) === 0) break;
    await page.locator('.voice-stage').click();
    await page.waitForTimeout(100);
  }

  await waitForMyTurn(page, 45_000);
  await expect(page.getByLabel('你的发言')).toBeVisible();
});
