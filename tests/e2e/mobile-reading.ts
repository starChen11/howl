import { expect, type Page } from '@playwright/test';
import {
  closeJournal,
  openJournal,
  checkVisibleHistory,
  openVisibleMenu,
  reachable,
  readableLine,
} from './readable-history';
import { checkDesktopArrival, openChannels } from './channel-history';
import { openLongSpeech } from './speech-fixture';

export const paint = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

export async function checkMobileIdentity(page: Page) {
  const list = page.locator('.feed__list');
  await openJournal(page);
  const position = await list.evaluate((el) => el.scrollTop);
  await closeJournal(page);
  const button = page.getByRole('button', { name: /我的身份/ });
  const card = page.getByRole('region', { name: '你的身份' });
  await reachable(button);
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const close = card.getByRole('button', { name: '收起', exact: true });
  await reachable(close);
  for (const part of ['role', 'nick', 'goal', 'skills']) {
    await reachable(card.locator('.idcard__' + part));
  }
  await openVisibleMenu(page);
  await expect(card).toBeVisible();
  await close.click();
  await expect(button).toBeFocused();
  await expect(card).toBeHidden();
  await openJournal(page);
  await paint(page);
  expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - position)).toBeLessThanOrEqual(1);
  expect(await readableLine(page, 'any')).toBe(true);
  await closeJournal(page);
}

export async function installStream(page: Page, seat: number) {
  // 新发言占用已提交版本的下一个序号。座号在每轮重复，不能拿来当流断点。
  let version = 0;
  page.on('response', async (response) => {
    if (!response.ok() || !/^\/api\/games\/[^/]+$/.test(new URL(response.url()).pathname)) return;
    const data: unknown = await response.json().catch(() => null);
    if (data && typeof data === 'object' && 'version' in data && typeof data.version === 'number') {
      version = Math.max(version, data.version);
    }
  });
  await page.addInitScript(() => {
    class Source {
      onmessage: ((event: MessageEvent) => void) | null = null;
      receive = (e: Event) =>
        this.onmessage?.(new MessageEvent('message', { data: (e as CustomEvent<string>).detail }));
      constructor() {
        window.addEventListener('test-stream', this.receive);
      }
      close() {
        window.removeEventListener('test-stream', this.receive);
      }
    }
    Object.defineProperty(window, 'EventSource', { configurable: true, value: Source });
  });
  return async (state: 'thinking' | 'error' | 'done') => {
    await page.evaluate(
      ({ type, seat, id }) =>
        window.dispatchEvent(
          new CustomEvent('test-stream', {
            detail: JSON.stringify({ type, seat, id, message: '连接中断', text: '' }),
          }),
        ),
      { type: state, seat, id: version + 1 },
    );
    await paint(page);
  };
}

export async function activeSpeech(page: Page, marked = false) {
  const emit = await installStream(page, 4);
  const stage = await openLongSpeech(page, 'wolf', 'thinking', marked);
  await emit('thinking');
  await expect(page.locator('.feed__thinking')).toContainText('4 号正在思考');
  return { stage, emit };
}

export async function readIdentityDuringSpeech({ page }: { page: Page }) {
  const { stage } = await activeSpeech(page);
  await checkMobileIdentity(page);
  await expect(stage).toContainText('我观察到前后两轮');
  const button = page.getByRole('button', { name: /我的身份/ });
  const card = page.getByRole('region', { name: '你的身份' });
  await button.press('Enter');
  await expect(card).toBeVisible();
  await expect(card).toBeFocused();
  await paint(page);
  await reachable(card.getByText(/队友：/));
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(card).toBeHidden();
  await openJournal(page);
  expect(await readableLine(page, 'last'), '查完身份能读到上一位的正文').toBe(true);
  await closeJournal(page);
  await button.click();
  for (const size of [
    { width: 720, height: 360 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await paint(page);
    await reachable(card.getByRole('button', { name: '收起', exact: true }));
    await openVisibleMenu(page);
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(card).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await openVisibleMenu(page);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(card).toBeHidden();
  await checkVisibleHistory(page);
  await expect(stage).toContainText('我观察到前后两轮');
}

export async function readShortHistory({ page }: { page: Page }) {
  await activeSpeech(page, true);
  // 360×720 查身份后直接展开手账，短句、降级标记和说话人都应可读。
  const identity = page.getByRole('button', { name: /我的身份/ });
  await identity.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await openJournal(page);
  await paint(page);
  expect(await readableLine(page, 'last'), '查身份后短句和降级标记同时可读').toBe(true);
  await reachable(page.locator('.feed__seat'));
  await reachable(page.locator('.feed__degraded'));
  await reachable(page.locator('.feed__thinking'));
  await reachable(page.getByRole('button', { name: '收起记录' }));
  await page.locator('.feed__list').press('Home');
  await paint(page);
  expect(await readableLine(page, 'first'), '查身份后从头读短句').toBe(true);
  await page.locator('.feed__list').press('End');
  await closeJournal(page);
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 360, height: 568 });
  await page.getByRole('button', { name: /自曝身份/ }).click();
  await openJournal(page);
  await expect(page.locator('.feed__degraded')).toHaveText('（模型降级）');
  await page.getByRole('button', { name: '收起记录' }).click();
  await page.getByRole('button', { name: /^展开记录/ }).click();
  await paint(page);
  expect(await readableLine(page, 'last'), '短句后有降级标记也能看清正文').toBe(true);
  await reachable(page.locator('.feed__seat'));
  await reachable(page.locator('.feed__degraded'));
  await reachable(page.locator('.feed__thinking'));
  await openVisibleMenu(page);
  await closeJournal(page);
  await reachable(page.getByRole('group', { name: '确认自曝' }));
}

async function readFromStart(page: Page) {
  await openJournal(page);
  const list = page.locator('.feed__list');
  await list.press('Home');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  await closeJournal(page);
  await page.getByRole('button', { name: /自曝身份/ }).click();
  await page.getByRole('button', { name: /^展开记录/ }).click();
  await paint(page);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await readableLine(page, 'first'), '展开留在首条时就能读第一行').toBe(true);
  await closeJournal(page);
  await page.getByRole('group', { name: '确认自曝' }).getByRole('button', { name: '取消' }).click();
  await openJournal(page);
  await list.press('End');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await closeJournal(page);
}

export async function readWhileThinking({ page }: { page: Page }) {
  const { stage, emit } = await activeSpeech(page);
  const live = page.locator('.feed__thinking');
  const fold = page.getByRole('button', { name: '收起记录' });
  const expand = page.getByRole('button', { name: /^展开记录/ });
  for (const height of [568, 640, 720]) {
    await page.setViewportSize({ width: 360, height });
    await paint(page);
    await checkVisibleHistory(page);
    if (height === 568) await readFromStart(page);
    await page.getByRole('button', { name: /自曝身份/ }).click();
    const confirm = page.getByRole('group', { name: '确认自曝' });
    await reachable(confirm);
    await checkVisibleHistory(page);
    await reachable(live);
    if (height === 568) {
      const trigger = page.getByRole('button', { name: /我的身份/ });
      const card = page.getByRole('region', { name: '你的身份' });
      await trigger.click();
      await reachable(card.locator('.idcard__role'));
      await card.press('End');
      const team = card.getByText(/队友：/);
      await expect(team).toBeInViewport({ ratio: 1 });
      await reachable(team);
      await reachable(live);
      await openVisibleMenu(page);
      await card.getByRole('button', { name: '收起', exact: true }).click();
      await expect(trigger).toBeFocused();
      for (const control of await stage.getByRole('button').all()) await reachable(control);
      await openJournal(page);
      await expect.poll(() => readableLine(page, 'last')).toBe(true);
      await closeJournal(page);
      await reachable(confirm);
    }
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(live).toContainText('4 号正在思考');
    await reachable(live);
    await expect(stage).toContainText('我观察到前后两轮');
    for (const button of await stage.getByRole('button').all()) await reachable(button);
    await expand.click();
    expect(await readableLine(page, 'last')).toBe(true);
    // 先折叠再查看身份。主动回到正文不应要求再手动收起卡片。
    await fold.click();
    const identity = page.getByRole('button', { name: /我的身份/ });
    await identity.click();
    await expect(identity).toHaveAttribute('aria-expanded', 'true');
    await reachable(expand);
    if (height === 640) await expand.press('Enter');
    else await expand.click();
    await paint(page);
    expect(await readableLine(page, 'last'), '查身份时主动展开也要能看全正文').toBe(true);
    await expect(identity).toHaveAttribute('aria-expanded', 'false');
    if (height === 640) await expect(page.getByRole('tab', { name: '发言记录' })).toBeFocused();
    await reachable(live);
    await closeJournal(page);
    await reachable(confirm);
    await expect(stage).toContainText('我观察到前后两轮');
    await confirm.getByRole('button', { name: '取消' }).click();
    await expect(confirm).toHaveCount(0);
  }
  await page.setViewportSize({ width: 360, height: 568 });
  await emit('error');
  await expect(live).toContainText('正在自动同步最新发言');
  await reachable(live);
  await checkVisibleHistory(page);
  await openJournal(page);
  await reachable(live);
  await closeJournal(page);
  await stage.getByRole('button', { name: '静音', exact: true }).click();
  await expect(stage).toHaveCount(0);
  await reachable(live);
  await emit('done');
  await expect(live).toHaveCount(0);
  await checkVisibleHistory(page);
}

export async function switchHistory({ page }: { page: Page }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { list, top, chat, publicTab, latest } = await openChannels(page);
  await expect(page.locator('.feed__text')).toHaveCount(7);
  const identity = page.getByRole('button', { name: /我的身份/ });
  await identity.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await openJournal(page);
  await chat.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.feed__text')).toHaveCount(4);
  await expect.poll(top).toBeGreaterThan(0);
  await list.hover();
  await page.mouse.wheel(0, -1200);
  await expect.poll(top).toBe(0);
  await paint(page);
  await closeJournal(page);
  await identity.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await openJournal(page);
  await publicTab.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect(latest).toHaveCount(0);
  await expect.poll(top).toBeGreaterThan(0);
  await expect(page.getByText(/狼队讨论 0/)).toHaveCount(0);
  await chat.click();
  await paint(page);
  expect(await top()).toBe(0);
  await expect(latest).toHaveCount(0);
  await publicTab.click();
  await expect.poll(top).toBeGreaterThan(0);
  for (const collapse of [false, true]) {
    if (collapse) {
      await chat.click();
      await page.getByRole('button', { name: '收起记录' }).click();
    }
    await page.getByRole('button', { name: '菜单（ESC）' }).click();
    await page.getByRole('tab', { name: '公开事件' }).click();
    // 在点击之前订阅高亮，避免 Playwright 自动等待掩盖中间滚动的帧。
    await page.locator('.feed').evaluate((feed) => {
      const observer = new MutationObserver(() => {
        const line = feed.querySelector('.feed__line--highlight');
        if (!line) return;
        observer.disconnect();
        requestAnimationFrame(() => {
          feed.setAttribute(
            'data-first-position',
            String(feed.querySelector('.feed__list')?.scrollTop),
          );
        });
      });
      feed.removeAttribute('data-first-position');
      observer.observe(feed, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    });
    await page.locator('.panel button:enabled').first().click();
    await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
    await expect(page.locator('.feed__line--highlight')).toContainText('发言内容 0');
    await expect(page.locator('.feed')).toHaveAttribute('data-first-position', '0');
    await paint(page);
    expect(await top()).toBe(0);
    expect(await readableLine(page, 'first')).toBe(true);
    await expect(publicTab).toHaveAttribute('aria-selected', 'true');
    expect(
      await page.evaluate(() => [scrollY, document.querySelector('.app__main')?.scrollTop]),
    ).toEqual([0, 0]);
    await list.press('End');
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
  }

  // 横屏写发言时，重开或切回公开页也要直接看到末行。
  await page.setViewportSize({ width: 568, height: 320 });
  await paint(page);
  await list.press('End');
  await expect.poll(top).toBeGreaterThan(0);
  await page.getByRole('button', { name: '收起记录' }).click();
  await page.getByRole('button', { name: /^展开记录/ }).click();
  await paint(page);
  expect(await readableLine(page, 'last'), '横屏发言重开记录后看全末行').toBe(true);
  await chat.click();
  await publicTab.click();
  await paint(page);
  expect(await readableLine(page, 'last'), '横屏发言切回公开页后看全末行').toBe(true);
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);

  // 首行也要测。贴齐整块记录的底部能保住末行，却会盖住正在读的开头。
  for (const [width, height] of [
    [568, 320],
    [720, 360],
  ] as const) {
    await page.setViewportSize({ width, height });
    await paint(page);
    for (const [current, other] of [
      [publicTab, chat],
      [chat, publicTab],
    ] as const) {
      await current.click();
      await list.press('Home');
      await expect.poll(top).toBe(0);
      await page.getByRole('button', { name: '收起记录' }).click();
      await page.getByRole('button', { name: /^展开记录/ }).click();
      await paint(page);
      expect(await readableLine(page, 'first'), '横屏发言重开记录后看全首行').toBe(true);
      await other.click();
      await current.click();
      await paint(page);
      expect(await top()).toBe(0);
      expect(await readableLine(page, 'first'), '横屏发言切回频道后看全首行').toBe(true);
      await expect(latest).toHaveCount(0);
      expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
    }
  }

  await checkDesktopArrival(page);
}
