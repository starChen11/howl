import { expect, test } from '@playwright/test';
import { resultBatches } from '../fixtures/result-batches';
import { openWithShortNarration } from './short-narration';
import { realTime } from './scheduling';

test.describe.configure(realTime);

test('同批公开结果先确认开枪或自曝再入夜，长按不能顺带关闭下一层', async ({ page }) => {
  for (const which of ['hunter', 'expose'] as const) {
    const { before, after, gameId } = await resultBatches(which);
    const delta = after.view.publicEvents.filter((e) => e.seq > before.version).map((e) => e.type);
    expect(delta).toContain(which === 'hunter' ? 'HUNTER_SHOOT' : 'SELF_EXPOSE');
    expect(delta).toContain('PLAYER_DIED');
    expect(delta.at(-1)).toBe('NIGHT_STARTED');
    let projection = before;
    let reads = 0;
    const path = '**/api/games/' + gameId;
    await page.route(path, (route) => {
      reads++;
      return route.fulfill({ json: projection });
    });
    await page.route(path + '/stream**', (route) => route.fulfill({ status: 204 }));
    await page.setViewportSize(
      which === 'hunter' ? { width: 1280, height: 800 } : { width: 360, height: 720 },
    );
    await openWithShortNarration(page, '/?game=' + gameId);
    await expect(page.locator('.app')).toBeVisible();
    const result = page.getByRole('alertdialog');
    if (which === 'hunter') await expect(result).toContainText('9 号被放逐');
    if (await result.isVisible()) await result.getByRole('button', { name: '知道了' }).click();
    projection = after;
    await expect(result).toContainText(which === 'hunter' ? /9 号猎人开枪带走 2 号/ : /1 号自曝/);
    const confirm = result.getByRole('button', { name: '知道了' });
    await expect(confirm).toBeFocused();
    await expect(result).not.toContainText('天黑请闭眼');
    if (which === 'expose') {
      const body = result.locator('.result-modal__body');
      await expect(body).toContainText('昨晚是平安夜');
      expect((await body.innerText()).split('\n')).toEqual([
        expect.stringContaining('1 号自曝'),
        expect.stringContaining('昨晚是平安夜'),
      ]);
    }
    const count = reads;
    await expect.poll(() => reads).toBeGreaterThan(count);
    await page.keyboard.down('Escape');
    await expect(result).toContainText('第 2 夜');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(result).toContainText('第 2 夜');
    await expect(result).toHaveCount(0, { timeout: 3500 });
    const closed = reads;
    await expect.poll(() => reads).toBeGreaterThan(closed);
    await expect(result).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    const menu = page.getByRole('dialog', { name: '游戏菜单' });
    await expect(menu).toBeVisible();
    await menu.getByRole('tab', { name: '席位' }).click();
    if (which === 'hunter') {
      for (const seat of [2, 9]) {
        const text = '已发言 · 已出局';
        const card = page.locator('.seat-card[data-seat="' + seat + '"]');
        await expect(card.locator('.seat-card__status')).toContainText(text);
        await expect(card).toHaveAccessibleName(new RegExp(text));
        const button = menu.getByRole('button', { name: new RegExp(seat + ' 号：' + text) });
        await expect(button).toContainText(text);
        expect
          .soft(
            await button.evaluate((el) =>
              [el, el.querySelector('.seat__status') ?? el].some((node) =>
                getComputedStyle(node).textDecorationLine.includes('line-through'),
              ),
            ),
          )
          .toBe(false);
      }
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});
