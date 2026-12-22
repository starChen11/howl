import { expect, type Page } from '@playwright/test';
import { checkVisibleHistory, openVisibleMenu, reachable, readableLine } from './readable-history';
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
  const position = await list.evaluate((el) => el.scrollTop);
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
  await paint(page);
  expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - position)).toBeLessThanOrEqual(1);
  expect(await readableLine(page, 'any')).toBe(true);
}

export async function activeSpeech(page: Page) {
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
  const stage = await openLongSpeech(page, 'wolf', 'thinking');
  const emit = async (state: 'thinking' | 'error' | 'done') => {
    await page.evaluate(
      (type) =>
        window.dispatchEvent(
          new CustomEvent('test-stream', {
            detail: JSON.stringify({ type, seat: 4, id: 4, message: '连接中断', text: '' }),
          }),
        ),
      state,
    );
    await paint(page);
  };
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
  expect(await readableLine(page, 'last'), '查身份时仍能读到上一位的正文').toBe(true);
  await reachable(card.getByText(/队友：/));
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(card).toBeHidden();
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
  await expect(button).toBeHidden();
  await openVisibleMenu(page);
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(card).toBeHidden();
  await checkVisibleHistory(page);
  await expect(stage).toContainText('我观察到前后两轮');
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
      for (const control of await stage.getByRole('button').all()) await reachable(control);
      await openVisibleMenu(page);
      await card.getByRole('button', { name: '收起', exact: true }).click();
      await expect(trigger).toBeFocused();
      await expect.poll(() => readableLine(page, 'last')).toBe(true);
      await reachable(confirm);
    }
    await fold.click();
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
    if (height === 640) await expect(fold).toBeFocused();
    await reachable(live);
    await reachable(confirm);
    await expect(stage).toContainText('我观察到前后两轮');
    await confirm.getByRole('button', { name: '取消' }).click();
    await expect(confirm).toHaveCount(0);
  }
  await page.setViewportSize({ width: 360, height: 568 });
  await fold.click();
  await emit('error');
  await expect(live).toContainText('正在自动同步最新发言');
  await reachable(live);
  await expand.click();
  await checkVisibleHistory(page);
  await reachable(live);
  await fold.click();
  await stage.getByRole('button', { name: '静音', exact: true }).click();
  await expect(stage).toHaveCount(0);
  await reachable(live);
  await emit('done');
  await expect(live).toHaveCount(0);
  await expand.click();
  await checkVisibleHistory(page);
}

export async function switchHistory({ page }: { page: Page }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const gameId = 'two-channels';
  const ev = (seq: number, type: string, payload: object) => ({
    gameId,
    seq,
    ts: seq,
    type,
    payload,
    visibleTo: type === 'WOLF_CHAT_POSTED' ? 'wolves' : 'public',
  });
  const publicEvents = [
    ev(5, 'DAY_STARTED', { day: 1, diedLastNight: [9], speechStartSeat: 2 }),
    ...Array.from({ length: 7 }, (_, k) =>
      ev(6 + k, 'SPEECH', { seat: k + 2, text: '发言内容 ' + k + '。'.repeat(2) }),
    ),
  ];
  const privateEvents = Array.from({ length: 4 }, (_, k) =>
    ev(k + 1, 'WOLF_CHAT_POSTED', {
      seat: k % 2 ? 7 : 8,
      text: '狼队讨论 ' + k + '。听过第一位的发言以后，再确定最后的选择。',
      round: 'night-chat',
    }),
  );
  const view = {
    self: { seat: 1, role: 'wolf', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 1,
    aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8],
    deadSeats: [9],
    sheriffSeat: 6,
    badge: 'held',
    pending: 'speak',
    publicEvents,
    privateEvents,
    legalTargets: [],
    knowledge: {
      teammates: [7, 8],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
  };
  await page.route('**/api/games/two-channels**', (r) =>
    r.request().url().endsWith('/two-channels')
      ? r.fulfill({
          json: {
            view,
            version: 12,
            seed: 13,
            ai: { mode: 'scripted', model: null },
            timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 91 },
          },
        })
      : r.fulfill({ status: 204 }),
  );
  await page.goto('/?game=' + gameId);
  await page.getByRole('button', { name: '知道了' }).click();

  const list = page.locator('.feed__list');
  const top = () => list.evaluate((el) => el.scrollTop);
  const chat = page.getByRole('tab', { name: /狼队讨论/ });
  const publicTab = page.getByRole('tab', { name: '公开发言' });
  const latest = page.getByRole('button', { name: /有新发言/ });
  await expect(page.locator('.feed__text')).toHaveCount(7);
  const identity = page.getByRole('button', { name: /我的身份/ });
  await identity.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await chat.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.feed__text')).toHaveCount(4);
  await expect.poll(top).toBeGreaterThan(0);
  await list.hover();
  await page.mouse.wheel(0, -1200);
  await expect.poll(top).toBe(0);
  await paint(page);
  await identity.click();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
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

  // 横屏写发言时，整个记录框比主区高。重开或切回公开页也要直接看到末行。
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
}
