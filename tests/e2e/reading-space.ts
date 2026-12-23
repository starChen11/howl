import { expect, type Locator, type Page } from '@playwright/test';
import { activeSpeech, paint } from './mobile-reading';
import { openJournal, checkVisibleHistory, reachable, readableLine } from './readable-history';

/** 与手机共用同一批播报和提示，按剩余高度检查桌面两栏。 */
export async function readDesktopHistory({ page }: { page: Page }) {
  const { stage, emit } = await activeSpeech(page);
  const live = page.locator('.feed__thinking');
  for (const [width, height] of [
    [1024, 600],
    [1280, 650],
    [1024, 700],
    [1280, 720],
    [1366, 768],
    [1100, 800],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await paint(page);
    expect(await readableLine(page, 'any'), `${width}×${height} 正文`).toBe(true);
    await reachable(page.getByRole('tab', { name: '发言记录' }));
    await reachable(live);
    await reachable(stage.getByRole('button', { name: '下一条' }));
    if (height === 600 || height === 720) {
      await checkVisibleHistory(page);
      await emit('error');
      await expect(live).toContainText('正在自动同步');
      await reachable(live);
      await checkVisibleHistory(page);
      await emit('thinking');
      await expect(live).toContainText('4 号正在思考');
    }
  }
}

async function toggleAtCenter(page: Page, toggle: Locator, input: 'tap' | 'click' | 'key') {
  const [x, y] = await toggle.evaluate((button) => {
    const r = button.getBoundingClientRect();
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    if (!button.contains(document.elementFromPoint(cx, cy))) throw Error('记录按钮中心被挡住');
    return [cx, cy] as const;
  });
  if (input === 'tap') await page.touchscreen.tap(x, y);
  else if (input === 'click') await page.mouse.click(x, y);
  else {
    await toggle.focus();
    await page.keyboard.press('Enter');
  }
  await paint(page);
}

/** 只在收起之前滚到记录。展开后不允许借用定位器的自动滚动。 */
export async function readLandscapeHistory({ page }: { page: Page }) {
  await activeSpeech(page);
  const main = page.locator('.app__main');
  const toggle = page.locator('.feed__toggle');
  await openJournal(page);
  for (const [width, height, input] of [
    [568, 320, 'tap'],
    [720, 360, 'click'],
    [844, 390, 'key'],
    [360, 568, 'tap'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await paint(page);
    const point = await main.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.right - 2, r.top + r.height / 2] as const;
    });
    await page.mouse.move(...point);
    await page.mouse.wheel(0, 840);
    // 横屏变宽时，滚轮还没生效就能看见一行。等主区真正到底，再测按钮中心。
    await expect
      .poll(() => main.evaluate((el) => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop)))
      .toBeLessThan(1);
    await expect.poll(() => readableLine(page, 'any')).toBe(true);
    await toggleAtCenter(page, toggle, input);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggleAtCenter(page, toggle, input);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await readableLine(page, 'any'), `${width}×${height} 展开后直接看见原话`).toBe(true);
    await reachable(page.locator('.feed__thinking'));
    if (input === 'key') await expect(page.getByRole('tab', { name: '发言记录' })).toBeFocused();
    expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
    await expect(page.locator('.galgame-stage')).toContainText('我观察到前后两轮');
  }
}
