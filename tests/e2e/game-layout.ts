import { expect, test, type Page } from '@playwright/test';
import { dismissResultModal, waitForMyTurn } from './helpers';
import { openWithShortNarration } from './short-narration';

export async function checkPhoneWidth({ page }: { page: Page }) {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?seed=13');

  // 等界面真的挂载：加载屏只有一行字，永远不会溢出（评审 C-116 的假绿）。
  await expect(page.locator('.app')).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

export async function checkDesktopColumns({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  const columns = await page.evaluate(() => {
    const main = document.querySelector('.app__main');
    if (main === null) return '';
    return getComputedStyle(main).gridTemplateColumns;
  });
  // 侧栏 280px + 主栏
  expect(columns.split(' ').filter(Boolean)).toHaveLength(2);
  await expect(page.locator('.app__side .idcard')).toBeVisible();
  await expect(page.locator('.feed')).toBeVisible();

  // RFC-033 AC-4 / 演进 RFC-012 AC-9：未开 ESC 菜单时，主屏即常驻渲染全部 9 席角色卡。
  const roster = page.locator('.seat-roster');
  await expect(roster).toBeVisible();
  await expect(roster.locator('.seat-card')).toHaveCount(9);
  await expect(roster.locator('.seat-card .char-avatar')).toHaveCount(9);
  await expect(roster.locator('.seat-card__you')).toHaveCount(1);

  // ESC 菜单的「席位」tab 同步保留带头像只读列表。
  await page.getByRole('button', { name: '菜单（ESC）' }).click();
  await page.getByRole('tab', { name: '席位' }).click();
  await expect(page.locator('.seats')).toBeVisible();
  await expect(page.locator('.seat__button')).toHaveCount(9);
  await expect(page.getByRole('button', { name: /^1 号：/ })).toBeVisible();
}

export async function checkSeatRoster({ page }: { page: Page }) {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithShortNarration(page, '/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await waitForMyTurn(page);
  await dismissResultModal(page);

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 360, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    const roster = page.locator('.seat-roster');
    await expect(roster).toBeVisible();
    const cards = roster.locator('.seat-card');
    await expect(cards).toHaveCount(9);

    const snapshot = await page.evaluate(() => {
      const rosterEl = document.querySelector('.seat-roster');
      const statusEl = document.querySelector('.status');
      const items = Array.from(document.querySelectorAll('.seat-roster .seat-card'));
      const texts = items.map((el) => el.textContent ?? '');
      const hasAvatar = items.every(
        (el) => el.querySelector('.char-avatar img, .char-avatar__fallback') !== null,
      );
      const hasNick = items.every(
        (el) => (el.querySelector('.seat-card__nick')?.textContent?.trim().length ?? 0) > 0,
      );
      const hasStatus = items.every(
        (el) => (el.querySelector('.seat-card__status')?.textContent?.trim().length ?? 0) > 0,
      );
      const aliveNickDecorations = items
        .filter((el) => !el.classList.contains('seat-card--dead'))
        .map((el) => {
          const nick = el.querySelector('.seat-card__nick');
          return nick === null ? '' : getComputedStyle(nick).textDecorationLine;
        });
      const deadNickDecorations = items
        .filter((el) => el.classList.contains('seat-card--dead'))
        .map((el) => {
          const nick = el.querySelector('.seat-card__nick');
          return nick === null ? '' : getComputedStyle(nick).textDecorationLine;
        });
      const speakingCount = items.filter((el) =>
        el.classList.contains('seat-card--speaking'),
      ).length;
      const selfCount = items.filter((el) => el.querySelector('.seat-card__you') !== null).length;
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        rosterHeight: rosterEl?.getBoundingClientRect().height ?? 0,
        statusHeight: statusEl?.getBoundingClientRect().height ?? 0,
        hasAvatar,
        hasNick,
        hasStatus,
        aliveNickDecorations,
        deadNickDecorations,
        speakingCount,
        selfCount,
        texts,
      };
    });

    expect(snapshot.overflowX, `${viewport.width}px 整页横向溢出`).toBeLessThanOrEqual(0);
    expect(snapshot.hasAvatar).toBe(true);
    expect(snapshot.hasNick).toBe(true);
    expect(snapshot.hasStatus).toBe(true);
    expect(snapshot.aliveNickDecorations.length).toBeGreaterThan(0);
    expect(
      snapshot.aliveNickDecorations.every((line) => line === 'none'),
      `${viewport.width}px 存活席位昵称不应被划删除线: ${JSON.stringify(snapshot.aliveNickDecorations)}`,
    ).toBe(true);
    expect(
      snapshot.deadNickDecorations.every((line) => line.includes('line-through')),
      `${viewport.width}px 出局席位昵称应保留删除线`,
    ).toBe(true);
    expect(snapshot.selfCount).toBe(1);
    expect(snapshot.speakingCount).toBeGreaterThanOrEqual(1);
    for (let seat = 1; seat <= 9; seat += 1) {
      expect(snapshot.texts[seat - 1]).toContain(`${seat}号`);
    }
    if (viewport.width < 1024) {
      expect(snapshot.rosterHeight).toBeLessThanOrEqual(72);
      expect(snapshot.statusHeight).toBeLessThanOrEqual(84);
    }
  }
  // 复用这局已经到达的发言阶段，原来的无菜单检查全部结束后再打开菜单。
  await page.setViewportSize({ width: 1280, height: 800 });
  await test.step('白天对比度 · 发言、席位和帮助', () => checkDayContrast(page));
}

export async function checkSingleColumn({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  const columns = await page.evaluate(() => {
    const main = document.querySelector('.app__main');
    if (main === null) return '';
    return getComputedStyle(main).gridTemplateColumns;
  });
  expect(columns.split(' ').filter(Boolean)).toHaveLength(1);
}

export async function checkMenuKeyboard({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  const opener = page.getByRole('button', { name: '菜单（ESC）' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '游戏菜单' });
  await expect(dialog).toBeVisible();
  await expect
    .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true);

  let escaped = false;
  for (let hop = 0; hop < 24; hop += 1) {
    await page.keyboard.press('Tab');
    if (!(await dialog.evaluate((element) => element.contains(document.activeElement)))) {
      escaped = true;
      break;
    }
  }
  expect(escaped, 'Tab 焦点逃出了 aria-modal 对话框').toBe(false);
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => opener.evaluate((element) => element === document.activeElement))
    .toBe(true);
}

export async function checkInputBounds({ page }: { page: Page }) {
  await page.setViewportSize({ width: 390, height: 700 });
  await openWithShortNarration(page, '/?seed=13');
  await expect(page.locator('.app')).toBeVisible();

  // 等到输入区真的出现（玩家轮）
  await waitForMyTurn(page);
  await dismissResultModal(page);
  const box = page.getByLabel('你的发言');

  // 三段式布局：状态条 / 主区 / 底部，互不重叠。
  // 注意：主区内部滚动，席位可能滚到主区之外——它被主区裁剪，不算遮挡。
  const regions = await page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (element === null) return null;
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    return {
      banner: rect('.status'),
      main: rect('.app__main'),
      footer: rect('.app__footer'),
    };
  });

  type Box = { top: number; bottom: number; left: number; right: number };
  const toBox = (
    box: { x: number; y: number; width: number; height: number } | null,
  ): Box | null =>
    box === null
      ? null
      : { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };

  const overlap = (a: Box | null, b: Box | null): number => {
    if (a === null || b === null) return 0;
    const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const horizontal = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    return vertical > 0 && horizontal > 0 ? vertical : 0;
  };

  expect(overlap(regions.banner, regions.footer)).toBeLessThanOrEqual(0);
  expect(overlap(regions.main, regions.footer)).toBeLessThanOrEqual(0);

  // 输入框自身也不能盖住状态条与计时器（C-118：只比 banner/footer 会漏）。
  const input = await box.boundingBox();
  const bannerBox = await page.getByRole('banner').boundingBox();
  const timerBox = await page.getByRole('timer').boundingBox();
  expect(input).not.toBeNull();
  if (input !== null && bannerBox !== null) {
    expect(overlap(toBox(input), toBox(bannerBox))).toBeLessThanOrEqual(0);
  }
  if (input !== null && timerBox !== null) {
    expect(overlap(toBox(input), toBox(timerBox))).toBeLessThanOrEqual(0);
  }

  // 底部区域里的输入框必须真的可点（没被别的东西盖住）
  const hit = await box.evaluate((element) => {
    const { top, left, width, height } = element.getBoundingClientRect();
    const topElement = document.elementFromPoint(left + width / 2, top + height / 2);
    return element.contains(topElement) || element === topElement;
  });
  expect(hit).toBe(true);
}

export async function checkTruthHidden({ page }: { page: Page }) {
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();

  await expect(page.getByRole('button', { name: /真相视图/ })).toHaveCount(0);
}

export async function checkFocusRing({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  // 弹窗关闭后焦点可能落在 body 或禁用控件上；连续 Tab，直到落到可聚焦元素。
  let outline: { width: string; style: string } | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.keyboard.press('Tab');
    outline = await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null || element === document.body) return null;
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    if (outline !== null && Number.parseFloat(outline.width) > 0) break;
  }

  expect(outline).not.toBeNull();
  expect(Number.parseFloat(outline?.width ?? '0')).toBeGreaterThan(0);
  expect(outline?.style).not.toBe('none');
}

/** 用可见文字所在的实色底面。席位等半透明背景还要叠到下一层实色。 */
async function checkText(page: Page, selector: string, minimum = 1) {
  const ratios = await page.locator(selector).evaluateAll((elements) => {
    const rgb = (value: string) => {
      const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
      const [r, g, b, alpha = 1] = channels;
      if (!value.startsWith('rgb') || r === undefined || g === undefined || b === undefined)
        throw Error('无法核对颜色 ' + value);
      return { r, g, b, alpha };
    };
    const channel = (value: number): number => {
      const scaled = value / 255;
      return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (r: number, g: number, b: number) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

    const samples: number[] = [];
    for (const el of elements) {
      if (!el.textContent?.trim()) continue;
      const range = new Range();
      range.selectNodeContents(el);
      const visible = [...range.getClientRects()].some(
        (r) =>
          r.width > 0 &&
          r.height > 0 &&
          el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      );
      if (!visible) continue;
      let r = 0,
        g = 0,
        b = 0;
      let remaining = 1;
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.opacity !== '1') throw Error('文字存在额外的透明度 ' + node.className);
        if (!remaining) continue;
        if (style.backgroundImage !== 'none') throw Error('文字没有实色底面 ' + node.className);
        const color = rgb(style.backgroundColor);
        r += remaining * color.alpha * color.r;
        g += remaining * color.alpha * color.g;
        b += remaining * color.alpha * color.b;
        remaining *= 1 - color.alpha;
      }
      if (remaining > 0) throw Error('未找到完整背景 ' + el.className);
      const text = rgb(getComputedStyle(el).color);
      const fg = luminance(
        r + text.alpha * (text.r - r),
        g + text.alpha * (text.g - g),
        b + text.alpha * (text.b - b),
      );
      const bg = luminance(r, g, b);
      samples.push((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05));
    }
    return samples;
  });
  expect(ratios.length, selector + ' 可见文字不足').toBeGreaterThanOrEqual(minimum);
  for (const value of ratios) expect(value, selector).toBeGreaterThanOrEqual(4.5);
}

export async function checkContrast({ page }: { page: Page }) {
  await page.goto('/?seed=13');
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await expect(page.locator('.app')).toHaveAttribute('data-theme', 'night');
  await checkText(page, '.status__facts dt');
  await checkText(page, '.status__facts dd');
}

async function checkDayContrast(page: Page) {
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  await expect(page.locator('.app')).toHaveAttribute('data-theme', 'day');
  await expect(page.getByLabel('你的发言')).toBeVisible();
  for (const selector of [
    '.status__facts dt',
    '.status__facts dd',
    '.feed__seat',
    '.feed__text',
    '.feed__when',
  ]) {
    await checkText(page, selector);
  }

  await page.keyboard.press('Escape');
  await menu.getByRole('tab', { name: '席位' }).click();
  await expect(menu.locator('.seat__status')).toHaveCount(9);
  await checkText(page, '.seat__status');
  await menu.getByRole('tab', { name: '帮助' }).click();
  await checkText(page, '.term__trigger', 8);
  await menu.locator('.term__trigger').first().focus();
  await expect(menu.getByRole('tooltip')).toBeVisible();
  await checkText(page, '.term__hint');
}
