import { expect, type Page } from '@playwright/test';
import { installStream, paint } from './mobile-reading';
import { openJumpGame } from './record-jumps';
import { readableLine } from './readable-history';

/** 玩家刚把第一条原话滚到可见区域的下边缘。未读提醒出现前，首行仍须完整。 */
async function placeFirstLine(page: Page) {
  await page
    .locator('.feed__text')
    .first()
    .evaluate((text) => {
      const area = text.closest('.app__main');
      const range = new Range();
      range.selectNodeContents(text);
      const first = range.getClientRects()[0];
      if (!area || !first) throw Error('找不到首行或主区');
      area.scrollTop += Math.ceil(first.bottom - area.getBoundingClientRect().bottom);
    });
  await paint(page);
  expect(await readableLine(page, 'first'), '换人前首行完整').toBe(true);
}

/** 先按原来的立即换人路径，再让语音结束和同一句的流式终稿同时到达。 */
export async function checkQueuedReading(page: Page) {
  await page.setViewportSize({ width: 720, height: 435 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const list = page.locator('.feed__list');
  for (const edge of [false, true]) {
    if (edge) await installStream(page, 6);
    const queued = await openJumpGame(page, undefined, 'short-first');
    await page.getByRole('button', { name: '菜单（ESC）' }).click();
    await page.getByRole('tab', { name: '公开事件' }).click();
    await page.getByRole('button', { name: /2 号放弃遗言/ }).click();
    await expect(list).toBeFocused();
    if (edge) {
      await expect(queued.stage).toHaveAttribute('data-seq', '38');
      await expect(list.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
      await placeFirstLine(page);
    }
    await page.evaluate((withFinal) => {
      if (withFinal) {
        const detail = JSON.stringify({ type: 'done', id: 38, seat: 6, text: '短句。' });
        window.dispatchEvent(new CustomEvent('test-stream', { detail }));
      }
      Reflect.get(window, '__finishVoice')();
    }, edge);
    await expect(queued.stage).toHaveAttribute('data-seq', '39');
    await paint(page);
    expect(await readableLine(page, 'first'), '排队直接换人后仍能读到原话').toBe(true);
    await expect(page.locator('.feed__new')).toContainText('1 条');
    await expect(list.locator('[data-seq="38"]')).toHaveCount(1);
    await expect(list.locator('[data-seq="39"]')).toHaveCount(0);
    await expect(list).toBeFocused();
    expect(queued.actions).toEqual([]);
  }
}
