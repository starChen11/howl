import { expect, test, type Locator, type Page } from '@playwright/test';

const model = 'example/Qwen3-235B-A22B-Instruct-2507-long-context';

/** 所有文字行均要在裁剪范围内，过宽的英文模型名不能只留下省略号。 */
async function readable(locator: Locator) {
  await expect(locator).toBeVisible();
  const hidden = await locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    let top = 0,
      left = 0,
      right = innerWidth,
      bottom = innerHeight;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (Number(style.opacity) === 0) return 'transparent';
      const rect = node.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, rect.left);
        right = Math.min(right, rect.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
    }
    const lines = Array.from(range.getClientRects()).filter((r) => r.width && r.height);
    if (!lines.length) return 'empty';
    for (const r of lines) {
      if (r.left < left - 1 || r.right > right + 1 || r.top < top - 1 || r.bottom > bottom + 1)
        return { text: el.textContent, rect: r.toJSON(), left, right, top, bottom };
      for (const x of [r.left + 1, r.right - 1]) {
        const hit = document.elementFromPoint(x, (r.top + r.bottom) / 2);
        if (!el.contains(hit)) return 'covered ' + el.textContent;
      }
    }
    return null;
  });
  expect(hidden).toBeNull();
}

async function checkSeats(page: Page, desktop: boolean) {
  const roster = page.locator('.seat-roster');
  const cards = roster.locator('.seat-card');
  await expect(cards).toHaveCount(9);
  const rects = await cards.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().toJSON()),
  );
  expect(new Set(rects.map((r) => r.top)).size).toBe(1);
  if (desktop) {
    const width = await page.evaluate(() => innerWidth);
    expect(rects.every((r, i) => r.left >= (rects[i - 1]?.right ?? 0) && r.right <= width)).toBe(
      true,
    );
  } else
    expect(await roster.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(
      72,
    );
  for (const card of await cards.all()) {
    if (!desktop) {
      await card.evaluate((el) =>
        el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }),
      );
    }
    await expect(card.locator('.char-avatar')).toBeInViewport({ ratio: 0.95 });
    await readable(card.locator('.seat-card__nick'));
    await readable(card.locator('.seat-card__num'));
    await readable(card.locator('.seat-card__status'));
  }
}

test('RFC-012 · 两端常显真实模式、警徽、轮次和计时，席位与菜单分别可读', async ({ page }) => {
  const snapshot = {
    version: 1,
    seed: 13,
    ai: { mode: 'model', model },
    timer: { phase: 'DAY_SHERIFF_SIGNUP', totalSeconds: 120, remainingSeconds: 89 },
    view: {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SHERIFF_SIGNUP',
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [],
      sheriffSeat: null as number | null,
      badge: 'none',
      pending: 'sheriff-signup',
      publicEvents: [],
      privateEvents: [],
      legalTargets: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
    },
  };
  // 仅替换这个虚拟对局的服务端响应。没有模型、计时或浏览器能力开关。
  await page.route('**/api/games/status-sample**', async (route) => {
    if (route.request().url().endsWith('/status-sample')) await route.fulfill({ json: snapshot });
    else await route.fulfill({ status: 204 });
  });
  await page.goto('/?game=status-sample');
  const top = page.getByRole('banner', { name: '对局状态' });
  const mode = top.locator('.status__mode dd');
  const badge = top.locator('.status__badge dd');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: width === 360 ? 720 : 800 });
    for (const [phase, seat, state, text] of [
      ['DAY_SHERIFF_SIGNUP', null, 'none', '竞选中'],
      ['DAY_SHERIFF_ORDER', 4, 'held', '4 号（1.5 票）'],
      ['DAY_BADGE_TRANSFER', 4, 'held', '4 号移交中'],
      ['DAY_SPEECH', 6, 'held', '6 号（1.5 票）'],
      ['DAY_SPEECH', null, 'destroyed', '警徽已撕'],
      ['DAY_SPEECH', null, 'none', '本局无警长'],
    ] as const) {
      snapshot.version++;
      snapshot.ai = { mode: 'model', model };
      Object.assign(snapshot.view, {
        phase,
        sheriffSeat: seat,
        badge: state,
        pending: phase === 'DAY_SPEECH' ? 'speak' : null,
      });
      snapshot.timer.phase = phase;
      await expect(badge).toHaveText(text);
      await expect(mode).toContainText(model);
      await expect(top.getByRole('timer')).toContainText('秒');
      for (const fact of await top.locator('dd, [role="timer"]').all()) await readable(fact);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    snapshot.version++;
    snapshot.ai = { mode: 'scripted', model: '' };
    await expect(mode).toContainText('离线演示');
    await readable(mode);
  }
  for (const width of [360, 1023, 1024, 1100, 1280]) {
    const desktop = width >= 1024;
    await page.setViewportSize({ width, height: width === 360 ? 720 : 800 });
    const cols = await page
      .locator('.app__stage-col')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' '));
    expect(cols).toHaveLength(desktop ? 2 : 1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await checkSeats(page, desktop);
    await page.getByRole('button', { name: /我的身份/ }).click();
    await expect(page.locator('.idcard')).toBeVisible();
    await page.locator('.idcard__mobile-close').click();
    if (!desktop) await page.getByRole('button', { name: /展开记录/ }).click();
    await expect(page.getByRole('region', { name: '讨论内容' })).toBeVisible();
    if (!desktop) await page.getByRole('button', { name: '收起记录' }).click();
    const menu = page.getByRole('button', { name: '菜单（ESC）' });
    await menu.click();
    await page.getByRole('tab', { name: '席位' }).click();
    const seats = page.getByRole('dialog').getByRole('button', { name: /^[1-9] 号：/ });
    await expect(seats).toHaveCount(9);
    for (const seat of await seats.all()) await expect(seat).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
  }
});
