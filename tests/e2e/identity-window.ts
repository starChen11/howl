import { expect, type Locator, type Page } from '@playwright/test';
import { checkCardText, checkKeyboardFocus, tabTo } from './action-keys';
import { dismissResultModal } from './helpers';
import { installSpeech } from './speech-fixture';

type Night = 'wolf-vote' | 'witch' | 'check';

/** 先让 7 号发言，再送达投票。女巫和预言家从各自的真实首夜推进。 */
async function openNight(page: Page, point: Night) {
  const { step } = await import('../../src/engine/step');
  const { project } = await import('../../src/server/project');
  const { nightTrace, roleSeat } = await import('../fixtures/night');
  const { lobbyState, startActionOf } = await import('../fixtures/states');
  const seed = point === 'wolf-vote' ? 13 : point === 'witch' ? 15 : 4;
  const lobby = lobbyState({ seed });
  const initial = point === 'wolf-vote' ? step(lobby, startActionOf(lobby)) : nightTrace(seed);
  const { events } = initial;
  let { state } = initial;
  const act = (action: Parameters<typeof step>[1]) => {
    const next = step(state, action);
    expect(next.events.filter((event) => event.type === 'REJECTED')).toEqual([]);
    state = next.state;
    events.push(...next.events);
  };
  const snapshot = (pending: Night | 'chat' | null) => ({
    seed,
    view: project({ state, events, observer: 1, pending }),
    version: state.seq,
    ai: { mode: 'scripted' },
    timer: { phase: state.phase, totalSeconds: 120, remainingSeconds: 110 },
  });
  if (point !== 'wolf-vote') {
    act({ type: 'WOLF_KILL', seat: roleSeat(state, 'wolf'), target: 1, ts: 10 });
    if (point === 'witch')
      act({ type: 'SEER_CHECK', seat: roleSeat(state, 'seer'), target: 1, ts: 11 });
  }
  let data = snapshot(point === 'wolf-vote' ? 'chat' : point);
  const game = 'identity-' + point;
  const actions: unknown[] = [];
  await installSpeech(page, false);
  await page.route('**/api/games/' + game + '**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/' + game)) return route.fulfill({ json: data });
    if (request.url().endsWith('/actions')) actions.push(request.postDataJSON().action);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + game);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  if (point === 'wolf-vote') {
    act({ type: 'WOLF_CHAT', seat: 7, text: '这晚先看看大家的意见', ts: 1 });
    for (const seat of [1, 7, 8] as const) act({ type: 'WOLF_READY', seat, ts: 2 });
    act({ type: 'WOLF_VOTE', seat: 7, target: 2, confirmed: true, ts: 3 });
    act({ type: 'WOLF_VOTE', seat: 8, target: 9, confirmed: true, ts: 4 });
    data = snapshot(point);
    await expect(page.getByRole('region', { name: '当前发言' })).toContainText(
      '这晚先看看大家的意见',
    );
  }
  await expect(page.locator('.night .target-card')).toHaveCount(point === 'wolf-vote' ? 6 : 8);
  await page.evaluate(() => document.fonts.ready);
  return {
    actions,
    revealCheck() {
      act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: 20 });
      data = snapshot(null);
    },
  };
}

/** 触控前检查自然位置，不借助 Playwright 自动滚动。 */
async function hitPoints(buttons: Locator) {
  await expect(buttons.first()).toBeVisible();
  const blocked = await buttons.evaluateAll((nodes) =>
    nodes.flatMap((el) => {
      const r = el.getBoundingClientRect();
      for (const x of [0.1, 0.5, 0.9])
        for (const y of [0.1, 0.5, 0.9])
          if (!el.contains(document.elementFromPoint(r.x + x * r.width, r.y + y * r.height)))
            return [el.getAttribute('aria-label') ?? el.textContent];
      return [];
    }),
  );
  expect(blocked).toEqual([]);
}

async function touchMenu(page: Page) {
  const opener = page.getByRole('button', { name: '菜单（ESC）' });
  const dialog = page.getByRole('dialog', { name: '游戏菜单' });
  await hitPoints(opener);
  const center = await opener.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2] as const;
  });
  await page.touchscreen.tap(...center);
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(opener);
  await hitPoints(opener);
}

/** Home、End 和滚轮落点单独实测。中间行只滚卡片本身，逐字核对整段能否一次读到。 */
async function readCard(page: Page, point: Night) {
  const card = page.getByRole('region', { name: '你的身份' });
  await expect(card).toBeFocused();
  await page.keyboard.press('Home');
  await expect.poll(() => card.evaluate((el) => el.scrollTop)).toBe(0);
  await checkCardText(card.locator('.idcard__role'));
  const lines = card.locator(
    '.idcard__goal, .idcard__skills, .idcard__remaining, .idcard__facts li',
  );
  await expect(lines).toHaveCount(point === 'witch' ? 5 : point === 'check' ? 2 : 3);
  await page.keyboard.press('End');
  await expect
    .poll(() => card.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1);
  await checkCardText(lines.last());
  for (const line of await lines.all()) {
    await line.evaluate((el) => {
      const card = el.closest('.idcard');
      if (!card) throw new Error('未找到身份卡');
      const head = card.querySelector('.idcard__head');
      const sticky = head && getComputedStyle(head).position === 'sticky' ? head.clientHeight : 0;
      const box = el.getBoundingClientRect();
      card.scrollTop +=
        box.top +
        box.height / 2 -
        card.getBoundingClientRect().top -
        (card.clientHeight + sticky) / 2;
    });
    await checkCardText(line);
  }
}

export async function checkLandscapeIdentity({ page }: { page: Page }) {
  for (const point of ['wolf-vote', 'witch', 'check'] as const) {
    await page.setViewportSize({ width: 720, height: 360 });
    const { actions, revealCheck } = await openNight(page, point);
    const toggle = page.getByRole('button', { name: /我的身份/ });
    const pick = page.locator('.night .target-card').first();
    await hitPoints(page.locator('.night button:enabled'));
    if (point !== 'wolf-vote') await pick.tap();
    await toggle.tap();
    await hitPoints(page.getByRole('button', { name: '菜单（ESC）' }));
    await readCard(page, point);
    await touchMenu(page);
    await page.keyboard.press('Escape');
    await checkKeyboardFocus(toggle);
    await expect(page.locator('.idcard')).toBeHidden();
    await touchMenu(page);
    await hitPoints(page.locator('.night button:enabled'));
    if (point === 'wolf-vote') {
      await expect(page.getByRole('region', { name: '当前发言' })).toContainText(
        '这晚先看看大家的意见',
      );
    } else {
      await page.setViewportSize({ width: 360, height: 720 });
      await expect(pick).toHaveAttribute('aria-pressed', 'true');
      if (point === 'check') {
        revealCheck();
        await page.setViewportSize({ width: 1024, height: 600 });
        await expect(page.locator('.idcard__star-note')).toContainText('查 2 号');
        await checkCardText(page.locator('.idcard__star-note'));
      }
    }
    expect(actions).toEqual([]);
  }
}

export async function checkDesktopIdentity({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1024, height: 600 });
  const { actions } = await openNight(page, 'witch');
  const card = page.getByRole('region', { name: '你的身份' });
  const pick = page.locator('.night .target-card').first();
  await hitPoints(page.locator('.night button:enabled'));
  await pick.click();
  const end = card.locator('.idcard__potion-row').last();
  await card.hover();
  await page.mouse.wheel(0, 650);
  await expect
    .poll(() => card.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1);
  await checkCardText(end);
  await tabTo(page, card, 'Shift+Tab');
  await readCard(page, 'witch');
  await page.keyboard.press('Tab');
  const opener = page.getByRole('button', { name: '菜单（ESC）' });
  await checkKeyboardFocus(opener);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '游戏菜单' })).toBeFocused();
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(opener);
  for (const [width, height] of [
    [1024, 700],
    [1280, 650],
    [1024, 768],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.keyboard.press('Shift+Tab');
    await readCard(page, 'witch');
    await page.keyboard.press('Tab');
    await hitPoints(opener);
    await hitPoints(page.locator('.night button:enabled'));
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
  }
  expect(actions).toEqual([]);
}
