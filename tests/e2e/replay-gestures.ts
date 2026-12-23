import { expect, type Page } from '@playwright/test';

import { CLICK_DELAY_MS } from './helpers';
import { releasedSpeech } from './replay-readability';

const screens = [
  { width: 360, height: 720 },
  { width: 1280, height: 800 },
];

async function enterReplay(page: Page) {
  const { id, url, data } = await releasedSpeech('请先听听前面的发言。', '找出相互矛盾的理由。');
  await page.route(url, (route) => route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } }));
  await page.route(url + '/replay', (route) => route.fulfill({ json: data }));
  await page.route(url + '/stream**', (route) => route.fulfill({ status: 204 }));
  await page.goto('/?game=' + id);
  await page.getByRole('button', { name: '进入完整复盘' }).click();
  await expect(page.getByRole('region', { name: '节点详情' })).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  return page.getByRole('navigation', { name: '复盘菜单' });
}

export async function checkDrawerClicks({ page }: { page: Page }) {
  const posts: string[] = [];
  // 用独立局开局时的真实投影。整页导航后第一次读取需要有完整的对局响应。
  const { id: gameId, url: nextGame, active } = await releasedSpeech('新局发言。', '新局判断。');
  await page.route('**/api/games', (route) => {
    posts.push(route.request().method() + ' create');
    return route.fulfill({ status: 201, json: { gameId } });
  });
  await page.route(nextGame + '**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/play')) {
      posts.push(route.request().method() + ' play');
      return route.fulfill({ status: 202, json: { ok: true } });
    }
    if (url.endsWith('/' + gameId)) return route.fulfill({ json: active });
    return route.fulfill({ status: 204 });
  });

  for (const size of screens) {
    await page.setViewportSize(size);
    const menu = await enterReplay(page);
    const url = page.url();
    const name = size.width === 360 ? '视角' : '身份';
    const opener = menu.getByRole('button', { name, exact: true });
    const drawer = page.getByRole('dialog', { name });
    const restart = page.getByRole('button', { name: '再来一局', exact: true });
    for (const via of ['单击', '双击', '连点']) {
      await opener.click();
      await expect(drawer).toBeFocused();
      const box = await restart.boundingBox();
      if (!box) throw Error('遮罩下应有再来一局按钮');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const atPoint = () =>
        page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.className, [x, y] as const);
      expect(await atPoint()).toBe('replay__drawer-backdrop');
      if (via === '单击') await page.mouse.click(x, y);
      else if (via === '双击') await page.mouse.dblclick(x, y, { delay: CLICK_DELAY_MS });
      else {
        await page.touchscreen.tap(x, y);
        await page.touchscreen.tap(x, y);
      }
      await expect(drawer).toHaveCount(0);
      await expect(opener).toBeFocused();
      await expect(page).toHaveURL(url);
      expect(
        await restart.evaluate((el, [a, b]) => el.contains(document.elementFromPoint(a, b)), [
          x,
          y,
        ] as const),
      ).toBe(true);
      expect(posts, via).toEqual([]);
    }
    if (size.width === 360) await restart.press('Enter');
    else await restart.click();
    await expect(page).toHaveURL((address) => address.search === '?game=' + gameId);
    // 等新牌桌接管页面，再改下一轮屏幕尺寸。只看到 URL 改变时导航可能仍在提交。
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(posts.splice(0)).toEqual(['POST create', 'POST play']);
  }
}

export async function checkDrawerKeyboard({ page }: { page: Page }) {
  for (const size of screens) {
    await page.setViewportSize(size);
    const menu = await enterReplay(page);
    for (const name of ['身份', '视角', '推理']) {
      const opener = menu.getByRole('button', { name, exact: true });
      const drawer = page.getByRole('dialog', { name });
      await opener.press('Enter');
      await expect(drawer).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(drawer.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
      await page.keyboard.down('Enter');
      await expect(opener).toBeFocused();
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await expect(drawer).toHaveCount(0);
      await expect(opener).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(drawer).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    }
  }
}
