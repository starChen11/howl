import { expect, test, type Locator } from '@playwright/test';

import { reachable } from './readable-history';

// 每页独立拦截模式和开局请求，不会访问真实模型、建立共享会话或启动对局。
test.describe.configure({ mode: 'parallel' });

const MODES = { modelAvailable: true, model: 'deepseek-flash', defaultMode: 'model' };
const SESSION = { sessionId: 'home', games: [] };
const SIZES = [
  { width: 360, height: 640 },
  { width: 360, height: 720 },
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
];

async function ready(button: Locator) {
  await expect(button).toBeEnabled();
  await reachable(button);
  const box = await button.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const size of SIZES) {
  test(`观星室入座 · ${size.width}×${size.height} 首屏直达与确认`, async ({ page }, info) => {
    const requests: string[] = [];
    const body: unknown[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/^\/(api|characters)\//.test(url.pathname))
        requests.push(request.method() + ' ' + url.pathname);
    });
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/ai-modes') return route.fulfill({ json: MODES });
      if (path === '/api/session') return route.fulfill({ json: SESSION });
      if (path === '/api/games') {
        body.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: { gameId: 'home-test' } });
      }
      return route.fulfill({ status: 503 });
    });
    await page.setViewportSize(size);
    await page.goto('/?home=1&seed=13');
    const capture = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => [scrollX, scrollY, document.documentElement.scrollWidth]),
      ).toEqual([0, 0, size.width]);
      await page.screenshot({
        path: info.outputPath(`${name}-${size.width}x${size.height}.png`),
        animations: 'disabled',
      });
    };
    const start = page.getByRole('button', { name: '开始一局' });
    await ready(start);
    await expect(page.getByText(/九人狼人杀/)).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/8 位 AI/)).toBeInViewport({ ratio: 1 });
    await capture('入座');
    expect(requests).toEqual([]);
    await page.keyboard.press('Tab');
    await expect(start).toBeFocused();
    await page.keyboard.press('Enter');
    const model = page.getByRole('radio', { name: /真实大模型对战/ });
    await expect(model).toBeFocused();
    await expect(page.getByText(MODES.model)).toBeInViewport({ ratio: 1 });
    await expect(model).not.toBeChecked();
    await expect(page.getByRole('radio', { name: /离线演示/ })).not.toBeChecked();
    await expect(page.getByRole('radio', { name: /屠边/ })).toBeChecked();
    const confirm = page.locator('.mode-picker__actions button').first();
    await expect(confirm).toBeDisabled();
    await reachable(confirm);
    await page.keyboard.press('Space');
    await expect(model).toBeChecked();
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: /屠城/ })).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await ready(confirm);
    await capture('设置');
    expect(requests).toEqual(['GET /api/ai-modes']);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText('启动');
    await ready(page.getByRole('button', { name: '重试启动本局' }));
    expect(requests).toEqual([
      'GET /api/ai-modes',
      'GET /api/session',
      'POST /api/games',
      'POST /api/games/home-test/play',
    ]);
    expect(body).toEqual([{ mode: 'slaughter-all', aiMode: 'model', seed: 13 }]);
  });
}

test('观星室入座 · 缺图、读取失败与长模型名，离线模式仍须主动确认', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const name = 'observer-long-name-'.repeat(6);
  const requests: string[] = [];
  await page.route('**/observatory/**', (route) => route.abort());
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === '/api/ai-modes' && requests.length > 1)
      return route.fulfill({
        json: {
          ...MODES,
          model: name,
          modelAvailable: false,
          unavailableReason: '当前服务以离线演示启动',
        },
      });
    return route.fulfill({ status: 503 });
  });
  await page.goto('/');
  const start = page.getByRole('button', { name: '开始一局' });
  await ready(start);
  await start.click();
  await expect(page.getByRole('alert')).toContainText('读取');
  const retry = page.getByRole('button', { name: '重新读取模式' });
  await ready(retry);
  await retry.click();
  const model = page.getByRole('radio', { name: '真实大模型对战', exact: true });
  await expect(model).toBeDisabled();
  await expect(model).toHaveAccessibleDescription(name + ' 当前服务以离线演示启动');
  await expect(page.getByText(name)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('当前服务以离线演示启动')).toBeInViewport({ ratio: 1 });
  const offline = page.getByRole('radio', { name: '离线演示', exact: true });
  await expect(offline).toBeFocused();
  await expect(offline).toHaveAccessibleDescription('固定脚本 不调用模型，不代表真实 AI 水平');
  await expect(offline.locator('..')).toHaveCSS('outline-style', 'solid');
  await expect(offline.locator('..')).toHaveCSS('outline-width', '2px');
  await expect(offline).not.toBeChecked();
  await offline.check();
  expect(requests).toEqual(['/api/ai-modes', '/api/ai-modes']);
  const confirm = page.getByRole('button', { name: '确认用「离线演示」开局' });
  await ready(confirm);
  expect(await page.evaluate(() => [scrollY, document.documentElement.scrollWidth])).toEqual([
    0, 360,
  ]);
  await confirm.dblclick();
  await expect(page.getByRole('alert')).toContainText('会话');
  expect(requests).toEqual(['/api/ai-modes', '/api/ai-modes', '/api/session']);
});

test('观星室入座 · 建局丢响应需再次确认，启动丢响应只重试已知局号', async ({ page }) => {
  const calls: string[] = [];
  const choices: unknown[] = [];
  await page.route('**/?game=same-id', (route) =>
    route.fulfill({ contentType: 'text/html', body: '已入座' }),
  );
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const first = !calls.includes(path);
    calls.push(path);
    if (path === '/api/ai-modes') return route.fulfill({ json: MODES });
    if (path === '/api/session') return route.fulfill({ json: SESSION });
    if (path === '/api/games') {
      choices.push(request.postDataJSON());
      return first ? route.abort() : route.fulfill({ status: 201, json: { gameId: 'same-id' } });
    }
    return first ? route.abort() : route.fulfill({ json: { started: false } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '开始一局' }).click();
  await page.getByRole('radio', { name: /离线演示/ }).check();
  await page.getByRole('button', { name: '确认用「离线演示」开局' }).dblclick();
  await expect(page.getByRole('alert')).toContainText('未能确认');
  expect(calls).toEqual(['/api/ai-modes', '/api/session', '/api/games']);
  await page.getByRole('button', { name: /确认.*开局/ }).click();
  await expect(page.getByRole('alert')).toContainText('启动');
  await page.getByRole('button', { name: '重试启动本局' }).click();
  await expect(page).toHaveURL(/\?game=same-id$/);
  expect(calls).toEqual([
    '/api/ai-modes',
    '/api/session',
    '/api/games',
    '/api/session',
    '/api/games',
    '/api/games/same-id/play',
    '/api/games/same-id/play',
  ]);
  expect(choices).toEqual(Array(2).fill({ mode: 'slaughter-side', aiMode: 'scripted' }));
});
