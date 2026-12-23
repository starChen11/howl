import { expect, type Locator, type Page } from '@playwright/test';

/** 不让自动滚动帮按钮过关。先看自然布局，再由真实键鼠来操作。 */
export async function reachable(target: Locator) {
  await expect(target).toBeVisible();
  const result = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return 'empty';
    let top = 0,
      bottom = innerHeight,
      left = 0,
      right = innerWidth;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      const box = p.getBoundingClientRect();
      if (style.overflowY !== 'visible') {
        top = Math.max(top, box.top + p.clientTop);
        bottom = Math.min(bottom, box.top + p.clientTop + p.clientHeight);
      }
      if (style.overflowX !== 'visible') {
        left = Math.max(left, box.left + p.clientLeft);
        right = Math.min(right, box.left + p.clientLeft + p.clientWidth);
      }
      if (Number(style.opacity) === 0) return 'hidden';
    }
    if (r.top < top - 1 || r.bottom > bottom + 1 || r.left < left - 1 || r.right > right + 1)
      return { rect: r.toJSON(), top, bottom, left, right };
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el.contains(hit) && Number(getComputedStyle(el).opacity) > 0 ? null : 'covered';
  });
  expect(result).toBeNull();
}

export async function openVisibleMenu(page: Page) {
  const trigger = page.getByRole('button', { name: '菜单（ESC）' });
  await reachable(trigger);
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '游戏菜单' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

/** 命中的是正文的一整行，排除只看到头像、昵称、日期或字形上半截。 */
export async function readableLine(page: Page, which: 'any' | 'first' | 'last') {
  return page.locator('.feed__text').evaluateAll((items, edge) => {
    const visible = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
      if (!element.textContent?.trim() || !lines.length) return false;
      let top = 0,
        bottom = innerHeight,
        left = 0,
        right = innerWidth;
      for (let p: Element | null = element; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (Number(style.opacity) === 0 || style.visibility !== 'visible') return false;
        const box = p.getBoundingClientRect();
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top + p.clientTop);
          bottom = Math.min(bottom, box.top + p.clientTop + p.clientHeight);
        }
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left + p.clientLeft);
          right = Math.min(right, box.left + p.clientLeft + p.clientWidth);
        }
      }
      const candidates =
        edge === 'first' ? lines.slice(0, 1) : edge === 'last' ? lines.slice(-1) : lines;
      return candidates.some(
        (r) =>
          r.left >= left - 1 &&
          r.right <= right + 1 &&
          r.top >= top - 1 &&
          r.bottom <= bottom + 1 &&
          [r.left + 1, (r.left + r.right) / 2, r.right - 1].every((x) =>
            element.contains(document.elementFromPoint(x, (r.top + r.bottom) / 2)),
          ),
      );
    };
    const candidates =
      edge === 'first' ? items.slice(0, 1) : edge === 'last' ? items.slice(-1) : items;
    return candidates.some(visible);
  }, which);
}

export async function checkVisibleHistory(page: Page) {
  await expect(page.locator('.feed__text').first()).toBeAttached();
  expect(await readableLine(page, 'any'), '尚未操作，就应能读到正文').toBe(true);
  await reachable(page.locator('.feed__list'));
  await openVisibleMenu(page);

  const collapse = page.getByRole('button', { name: '收起记录' });
  await reachable(collapse);
  await collapse.click();
  const expand = page.getByRole('button', { name: /^展开记录/ });
  await reachable(expand);
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expand.press('Enter');
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  expect(await readableLine(page, 'any'), '展开后直接看到正文').toBe(true);
  await reachable(page.locator('.feed__list'));
}

export async function readOlder(page: Page) {
  const list = page.locator('.feed__list');
  await list.hover();
  await page.mouse.wheel(0, -1 - (await list.evaluate((el) => el.scrollHeight)));
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
}

export async function checkWhileReading(page: Page) {
  const latest = page.getByRole('button', { name: /有新发言/ });
  await reachable(latest);
  await page.getByRole('button', { name: /自曝身份/ }).click();
  const confirm = page.getByRole('group', { name: '确认自曝' });
  await reachable(confirm);
  await reachable(latest);
  expect(await readableLine(page, 'first'), '展开确认时继续读首条正文').toBe(true);
  await confirm.getByRole('button', { name: '取消' }).click();
  await latest.click();
  await expect(latest).toHaveCount(0);
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
}

/** 二次确认占用额外高度。留在末尾的玩家应能继续读末行，取消后保留原选择。 */
export async function checkConfirmHistory(page: Page) {
  const list = page.locator('.feed__list');
  const confirm = page.getByRole('group', { name: '确认自曝' });
  await page.getByRole('button', { name: /自曝身份/ }).click();
  await reachable(confirm);
  await reachable(list);
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(confirm).toHaveCount(0);
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
}

export async function readHistory(page: Page) {
  await checkVisibleHistory(page);
  const list = page.locator('.feed__list');
  const box = await list.boundingBox();
  if (!box) throw new Error('讨论列表不可见');
  const distance = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(distance).toBeGreaterThan(0);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -distance - 1);
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeLessThan(1);
  await list.focus();
  await expect(list).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1);
  await reachable(page.getByRole('button', { name: '菜单（ESC）' }));
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
}

// 保留原有滚动与空间度量，始终排在自然状态和真实键鼠检查之后。
export const measureClippedFeed = async (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('.app__main');
    const feed = document.querySelector('.feed');
    const list = document.querySelector('.feed__list');
    if (main === null || feed === null || list === null) return null;
    const mainOverflowY = getComputedStyle(main).overflowY;
    const listOverflowY = getComputedStyle(list).overflowY;
    const userScrollable = (ov: string) => ov === 'auto' || ov === 'scroll';

    // 先让用户可滚的 .app__main 滚动到讨论区，检验真实裁剪交集可视高度与滚动能力。
    if (userScrollable(mainOverflowY)) main.scrollTop = main.scrollHeight;
    const mainRect = main.getBoundingClientRect();
    const feedRect = feed.getBoundingClientRect();
    const visibleTop = Math.max(feedRect.top, mainRect.top, 0);
    const visibleBottom = Math.min(feedRect.bottom, mainRect.bottom, window.innerHeight);
    const clippedHeight = Math.max(0, visibleBottom - visibleTop);

    let scrolledOffset = 0;
    if (userScrollable(listOverflowY) && list.scrollHeight > list.clientHeight) {
      list.scrollTop = 0;
      list.scrollTop = list.scrollHeight;
      scrolledOffset = list.scrollTop;
    } else if (userScrollable(mainOverflowY) && main.scrollHeight > main.clientHeight) {
      main.scrollTop = 0;
      main.scrollTop = main.scrollHeight;
      scrolledOffset = main.scrollTop;
    }
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mainOverflowY,
      listOverflowY,
      clippedHeight,
      lineCount: list.querySelectorAll('.feed__line').length,
      scrolledOffset,
    };
  });
