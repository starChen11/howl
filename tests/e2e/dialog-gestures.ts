import { expect, type Page } from '@playwright/test';
import { CLICK_DELAY_MS } from './helpers';

/** 底层按钮必须真的在遮罩后面。按屏幕坐标操作，避免定位器自动滚动或等待遮罩消失。 */
async function coveredSkip(page: Page, cover: string, touchMenu = false) {
  const skip = page.locator('.input__actions button').filter({ hasText: /^跳过$/ });
  const box = await skip.boundingBox();
  if (!box) throw Error('没有遗言跳过按钮');
  const x = box.x + box.width / 2;
  // WebKit 触摸时可能把贴近菜单边缘的点击移进菜单。仍点在跳过按钮内，留出指腹宽度。
  const y = box.y + (touchMenu ? box.height - 4 : box.height / 2);
  expect(
    await page.evaluate(({ x, y, cover }) => document.elementFromPoint(x, y)?.matches(cover), {
      x,
      y,
      cover,
    }),
  ).toBe(true);
  return { x, y };
}

export async function doubleClickDawn(page: Page) {
  const { x, y } = await coveredSkip(page, '.result-modal__backdrop');
  await page.mouse.dblclick(x, y, { delay: CLICK_DELAY_MS });
  await expect(page.getByRole('alertdialog', { name: '天亮了' })).toBeVisible();
  await expect(page.getByRole('button', { name: '知道了' })).toBeFocused();
}

export async function holdMenuClose(page: Page) {
  const words = page.getByRole('textbox', { name: '遗言' });
  await expect(words).toBeFocused();
  await page.keyboard.press('Escape');
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  await expect(menu).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
  await page.keyboard.down('Enter');
  await expect(words).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(words).toBeFocused();
}

export async function openLastWords(page: Page) {
  const { sheriffSignupTrace, skipSheriffElection } = await import('../fixtures/sheriff');
  const { project } = await import('../../src/server/project');
  const trace = sheriffSignupTrace({ seed: 2, killTarget: 1 });
  const { state, events } = skipSheriffElection(trace.state, { skipLastWords: false });
  const view = project({
    state,
    events: [...trace.events, ...events],
    observer: 1,
    pending: 'last-words',
  });
  expect(view.lastWords?.current).toBe(1);
  const actions: string[] = [];
  const path = '**/api/games/' + state.gameId;
  await page.route(path + '**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/' + state.gameId))
      return route.fulfill({
        json: {
          view,
          seed: 2,
          version: state.seq,
          ai: { mode: 'scripted' },
          timer: { phase: state.phase, totalSeconds: 120, remainingSeconds: 91 },
        },
      });
    if (request.url().endsWith('/actions')) actions.push(request.postDataJSON().action.type);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + state.gameId);
  const confirm = page.getByRole('button', { name: '知道了', exact: true });
  await expect(confirm).toBeFocused();
  return { confirm, actions };
}

export async function checkLastWordsGestures({ page }: { page: Page }) {
  const { confirm, actions } = await openLastWords(page);
  const { x, y } = await coveredSkip(page, '.result-modal__backdrop');
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  await expect(confirm).toBeFocused();
  await doubleClickDawn(page);
  await confirm.click();
  const words = page.getByRole('textbox', { name: '遗言' });
  await holdMenuClose(page);
  expect(actions).toEqual([]);
  await words.fill('我想再想想');
  await holdMenuClose(page);
  expect(actions).toEqual([]);
  await page.keyboard.press('Escape');
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  await expect(menu).toBeFocused();
  const point = await coveredSkip(page, '.menu__backdrop');
  await page.mouse.dblclick(point.x, point.y, { delay: CLICK_DELAY_MS });
  await expect(menu).toHaveCount(0);
  await expect(words).toHaveValue('我想再想想');
  expect(actions).toEqual([]);

  // 部分移动浏览器对两次相邻触点都发 detail=1 的 click。
  await words.focus();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  const tap = await coveredSkip(page, '.menu__backdrop', true);
  await page.touchscreen.tap(tap.x, tap.y);
  await expect(menu).toHaveCount(0);
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent,
      tap,
    ),
  ).toBe('跳过');
  await page.touchscreen.tap(tap.x, tap.y);
  await expect(words).toBeFocused();
  await expect(words).toHaveValue('我想再想想');
  expect(actions).toEqual([]);
  await words.press('Enter');
  await expect.poll(() => actions).toEqual(['SPEECH']);
}
