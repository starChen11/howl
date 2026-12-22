import { expect, type Page } from '@playwright/test';
import type { GameViewResponse } from '../../src/client/api';
import { checkCardText, holdChoice } from './action-keys';
import { dismissResultModal } from './helpers';
import { reachable } from './readable-history';
import { installSpeech } from './speech-fixture';

const sizes = [
  { width: 360, height: 720 },
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
];

async function hear(page: Page, count: number) {
  const stage = page.getByRole('region', { name: '当前发言' });
  const text = stage.locator('.voice-stage__text');
  const name = stage.locator('.voice-stage__speaker');
  const hint = stage.locator('.voice-stage__hint');
  await expect(stage).toBeVisible();
  await dismissResultModal(page);
  await expect(name).toContainText('5号');
  await expect(text).toContainText('5号发言。');
  await expect(hint).toContainText('还有 ' + count + ' 条');
  await expect(page.locator('.status__facts')).toContainText('5 号播报中 · 你待接手');
  await expect(page.locator('.seat-card--speaking')).toHaveCount(1);
  await expect(page.locator('.seat-card--speaking')).toHaveAttribute('data-seat', '5');
  await expect(page.locator('.vote button:enabled')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    for (const block of [name, text, hint]) await checkCardText(block);
    for (const label of ['下一条', '快进本轮', '静音'])
      await reachable(stage.getByRole('button', { name: label }));
  }
}

export async function checkHandoff(page: Page, sheriff: boolean) {
  const { ballotRounds } = await import('../fixtures/ballot-rounds');
  const { gameId, startSpeech, initial, receipt, pk, runoff, confirmed, other } =
    ballotRounds(sheriff);
  let frame: GameViewResponse = startSpeech;
  let disconnected = false;
  const requests: unknown[] = [];
  const url = '**/api/games/' + gameId;
  const type = sheriff ? 'SHERIFF_VOTE' : 'VOTE';
  await installSpeech(page, false);
  await page.setViewportSize(sizes[0] ?? { width: 360, height: 720 });
  await page.route(url + '**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/' + gameId)) {
      if (disconnected) return route.abort('internetdisconnected');
      return route.fulfill({ json: frame });
    }
    if (request.url().endsWith('/actions')) {
      requests.push(request.postDataJSON());
      if (requests.length === 1) {
        disconnected = true;
        return route.abort('internetdisconnected');
      }
      return route.fulfill({
        json: { events: confirmed.view.privateEvents, version: confirmed.version },
      });
    }
    return route.fulfill({ status: 204 });
  });
  const option = (seat: number) =>
    page.getByRole('button', { name: '投 ' + seat + ' 号', exact: true });
  const submit = (seat: number) => page.getByRole('button', { name: '确认投给 ' + seat + ' 号' });
  const skip = page.getByRole('button', { name: '弃权', exact: true });
  const stored = page.getByRole('region', { name: '投票回执' });
  const stage = page.getByRole('region', { name: '当前发言' });
  const voice = (name: string) => stage.getByRole('button', { name });
  await page.goto('/?game=' + gameId);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  frame = { ...initial, view: { ...initial.view, pending: null } };
  await hear(page, 4);
  await voice('下一条').click();
  await expect(stage).toContainText('6号发言。');
  await expect(stage).toContainText('还有 3 条');
  await expect(page.locator('.vote button:enabled')).toHaveCount(0);
  expect(requests).toEqual([]);
  await voice('快进本轮').click();
  await expect(skip).toBeEnabled();
  await expect(option(1)).toHaveCount(0);
  await expect(option(sheriff ? 6 : 4)).toHaveCount(0);
  await expect(page.locator('.feed__line')).toHaveCount(5);
  await option(2).click();
  await option(5).click();
  await expect(option(2)).toHaveAttribute('aria-pressed', 'false');
  await expect(option(5)).toHaveAttribute('aria-pressed', 'true');
  expect(requests).toEqual([]);
  await submit(5).click();
  const recheck = page.getByRole('button', { name: '重新核对' });
  await expect(recheck).toBeVisible();
  await expect(page.locator('.status__facts')).toContainText('正在核对');
  await expect(stored).toHaveCount(0);
  await expect(page.locator('.vote button:enabled')).toHaveCount(1);
  await recheck.click();
  expect(requests).toEqual([
    {
      expectedVersion: initial.version,
      action: { seat: 1, type, target: 5, ts: expect.any(Number) },
    },
  ]);
  frame = receipt;
  disconnected = false;
  await expect(stored).toContainText('投给 5 号');
  await expect(page.locator('.status__facts')).toContainText('已锁票');
  // 回执已经出现，不能等旧警告三秒后自行消失再算通过。
  expect(await page.locator('.app__error').allTextContents()).toEqual([]);
  await expect(page.locator('.vote button')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await expect(stored).toContainText('投给 5 号');
  await expect(stage).toHaveCount(0);

  frame = pk;
  await expect(stored).toHaveCount(0);
  await dismissResultModal(page);
  frame = { ...runoff, view: { ...runoff.view, pending: null } };
  await hear(page, 1);
  await page.setViewportSize({ width: 360, height: 720 });
  await voice('静音').click();
  await expect(option(8)).toBeEnabled();
  await expect(page.locator('.status__facts')).toContainText('请重投');
  await expect(page.locator('.vote .target-card')).toHaveCount(2);
  await expect(skip).toHaveCount(0);
  await expect(page.locator('.feed__line')).toHaveCount(7);
  await option(5).click();
  const taps = await holdChoice(page, option(8), submit(8));
  expect(requests).toHaveLength(1);
  await page.keyboard.press('Enter');
  expect(await taps()).toBe(1);
  await expect(stored).toContainText('投给 8 号');
  frame = confirmed;
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual({
    expectedVersion: runoff.version,
    action: { seat: 1, type, target: 8, ts: expect.any(Number) },
  });
  // 重新载入已死亡或已退水的观察者投影。没有本人票，也没有可操作选票。
  frame = other;
  await page.reload();
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await expect(page.locator('.vote')).toHaveCount(0);
  await expect(page.locator('.idcard__role')).toContainText(sheriff ? '6 号' : '4 号');
  expect(requests).toHaveLength(2);
}
