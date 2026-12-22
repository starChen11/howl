import { expect, type Locator, type Page } from '@playwright/test';
import { tabTo } from './action-keys';
import { openChannels } from './channel-history';
import { installStream, paint } from './mobile-reading';
import { firstGlyph, locateDuringPlayback, openJumpGame } from './record-jumps';
import { reachable, readableLine } from './readable-history';

type Letter = { seq: string; index: number };

/** 先记录用户眼前第一个完整的字，交接后反查同一条原话的这个字。 */
async function visibleLetter(list: Locator, saved?: Letter) {
  return list.evaluate((container, previous) => {
    const bounds = container.getBoundingClientRect();
    const range = document.createRange();
    for (const row of container.querySelectorAll<HTMLElement>('[data-seq]')) {
      const seq = row.dataset.seq;
      if (!seq || (previous && previous.seq !== seq)) continue;
      const span = row.querySelector('.feed__text');
      const text = span?.firstChild;
      if (!span || !(text instanceof Text) || span.getBoundingClientRect().bottom < bounds.top)
        continue;
      const end = previous ? previous.index + 1 : text.length;
      for (let i = previous?.index ?? 0; i < end; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getBoundingClientRect();
        if (
          r.width &&
          r.height &&
          r.top >= bounds.top - 1 &&
          r.bottom <= bounds.bottom + 1 &&
          span.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        )
          return { seq, index: i };
      }
    }
    return null;
  }, saved);
}

async function restInMiddle(page: Page, list: Locator, byKey: boolean) {
  await list.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  // 等真实翻页或滚轮停稳。不能把已经跟随末行的状态当成正在翻读。
  const settle = async (from: number) =>
    expect
      .poll(
        () =>
          list.evaluate(async (el, previous) => {
            const top = el.scrollTop;
            if (top <= previous || top >= el.scrollHeight - el.clientHeight - 2) return false;
            for (let i = 0; i < 4; i++) {
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
              if (el.scrollTop !== top) return false;
            }
            return true;
          }, from),
        { intervals: [16, 32, 50] },
      )
      .toBe(true);
  if (byKey) {
    await page.keyboard.press('PageDown');
    await settle(0);
    const first = await list.evaluate((el) => el.scrollTop);
    await page.keyboard.press('PageDown');
    await settle(first);
  } else {
    const { x, y, delta } = await list.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        delta: Math.round((el.scrollHeight - el.clientHeight) * 0.55),
      };
    });
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, delta);
    await settle(0);
  }
  const letter = await visibleLetter(list);
  if (!letter) throw Error('未能在记录中段停在完整文字上');
  return letter;
}

export async function keepReadingPosition({ page }: { page: Page }) {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined }),
  );
  const actions: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/actions'))
      actions.push(request.url());
  });
  const cases = [
    { width: 720, height: 360, keys: true },
    { width: 667, height: 375, reduced: true },
    { width: 568, height: 320 },
    { width: 360, height: 720, rotate: true },
    { width: 360, height: 420, reconnect: true, reduced: true },
    { width: 1024, height: 600 },
  ];
  for (const { width, height, keys = false, reconnect = false, reduced, rotate } of cases) {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await page.setViewportSize({ width, height });
    const { list, latest, addSpeech, finishSpeaking } = await openChannels(
      page,
      'arriving',
      reconnect,
    );
    await expect(page.locator('.feed__text')).toHaveCount(5);
    const letter = await restInMiddle(page, list, keys);
    const offsets = () =>
      page.evaluate(() => [scrollY, document.querySelector('.app__main')?.scrollTop]);
    const before = await offsets();
    const verify = async (count: number) => {
      await expect(latest).toContainText(count + ' 条');
      await paint(page);
      // 减少动态效果时，字号和行高都必须在下一次绘制后仍然正确。
      if (reduced) await paint(page);
      await expect(list).toBeFocused();
      expect(
        await visibleLetter(list, letter),
        width + '×' + height + ' 收到 ' + count + ' 条后原字仍在',
      ).toEqual(letter);
      expect(await offsets()).toEqual(before);
      await reachable(list);
      await reachable(latest);
      if (reconnect) await reachable(page.locator('.feed__thinking--error'));
    };
    if (!keys) {
      addSpeech();
      await verify(1);
    }
    finishSpeaking();
    await expect(page.locator('#speech')).toBeVisible();
    await verify(2);
    if (rotate) {
      await page.setViewportSize({ width: 568, height: 320 });
      await verify(2);
      await page.setViewportSize({ width, height });
      await verify(2);
    }
    await latest.click();
    await expect(latest).toHaveCount(0);
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await expect(page.locator('#speech')).toHaveValue('');
  }
  expect(actions).toEqual([]);
}

/** 再次翻读可能不改变已读计数。新发言、收起和重新展开后检查同一个字。 */
export async function readAgainAfterSpeech({ page }: { page: Page }) {
  await page.setViewportSize({ width: 568, height: 320 });
  const emit = await installStream(page, 9);
  const { stage, actions, queueNext } = await openJumpGame(page);
  const finish = () => page.evaluate(() => Reflect.get(window, '__finishVoice')());
  const list = page.locator('.feed__list');
  const toggle = page.locator('.feed__toggle');
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  const speaker = stage.locator('.voice-stage__speaker strong');
  await finish();
  await expect(stage).toHaveAttribute('data-seq', '39');
  await list.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await page.getByRole('tab', { name: '公开发言' }).hover();
  await page.mouse.wheel(0, -900);
  await expect
    .poll(() =>
      speaker.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    )
    .toBe(true);
  await finish();
  await expect(stage).toHaveCount(0);
  await expect(list.locator('[data-seq="39"]')).toHaveCount(1);
  await page.mouse.move(1, 1);
  await list.hover();
  await page.mouse.wheel(0, 86);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(70);
  await paint(page);
  const mark = await visibleLetter(list);
  if (!mark || mark.seq !== '36') throw new Error('未能重新翻到第 36 条原话');
  queueNext(8);
  await expect(stage).toHaveAttribute('data-seq', '40');
  await paint(page);
  expect(await visibleLetter(list, mark), '再次翻读后仍可读原字').toEqual(mark);
  await expect(list).toBeFocused();

  // 这个视角能进入两个频道。用实际键盘依次退回收起键。
  for (const control of [
    page.getByRole('tab', { name: /狼队讨论/ }),
    page.getByRole('tab', { name: '公开发言' }),
    toggle,
  ]) {
    await page.keyboard.press('Shift+Tab');
    await expect(control).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(toggle, '收起后展开键仍在主区').toBeInViewport();
  await reachable(toggle);
  await reachable(menu);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  await paint(page);
  expect(await visibleLetter(list, mark), '展开后仍可读原字').toEqual(mark);

  await reachable(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await finish();
  await expect(stage).toHaveCount(0);
  await reachable(toggle);
  queueNext(9);
  await expect(stage).toHaveAttribute('data-seq', '41');
  await paint(page);
  await reachable(toggle);
  await reachable(menu);
  await toggle.click();
  await paint(page);
  expect(await visibleLetter(list, mark), '收起时换人，展开后原字可读').toEqual(mark);

  // 频道、未读和同步提示同时出现时也能读到一整行。
  await page.setViewportSize({ width: 360, height: 420 });
  await list.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await reachable(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await emit('error');
  const status = page.locator('.feed__thinking');
  await expect(status).toContainText('正在自动同步最新发言');
  await reachable(status);
  await reachable(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await paint(page);
  await reachable(status);
  await reachable(page.locator('.feed__new'));
  expect(await readableLine(page, 'first'), '窄屏同步与新发言同时出现仍可读首行').toBe(true);
  await expect(stage).toHaveAttribute('data-seq', '41');
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  expect(actions).toEqual([]);
}

/** 打开身份收起记录、主动回到台词、再查旧话，三个空档各保留玩家最后的选择。 */
export async function chooseAcrossPauses({ page }: { page: Page }) {
  await page.setViewportSize({ width: 360, height: 420 });
  const { stage, actions, queueNext } = await openJumpGame(page, undefined, false);
  const list = page.locator('.feed__list');
  const toggle = page.locator('.feed__toggle');
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  const identity = page.getByRole('button', { name: /我的身份/ });
  const current = stage.locator('.voice-stage__speaker strong');
  const finish = () => page.evaluate(() => Reflect.get(window, '__finishVoice')());
  const continueWith = async (seat: 7 | 8 | 9) => {
    await expect(stage).toHaveCount(0);
    await paint(page);
    queueNext(seat);
    await expect(current).toHaveText(seat + '号');
    await paint(page);
  };

  await list.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await identity.click();
  const card = page.getByRole('region', { name: '你的身份' });
  await expect(card).toBeFocused();
  await tabTo(page, toggle);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await reachable(toggle);
  await finish();
  await continueWith(7);
  await expect(toggle).toBeFocused();
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle, '身份打开时换人仍能看到展开键').toBeInViewport();
  await reachable(toggle);
  await reachable(menu);
  await reachable(card.getByRole('button', { name: '收起', exact: true }));
  await page.keyboard.press('Enter');
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);

  await page.setViewportSize({ width: 720, height: 435 });
  await list.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await page.getByRole('tab', { name: '公开发言' }).hover();
  await page.mouse.wheel(0, -1400);
  const start = () => firstGlyph(stage.locator('.voice-stage__text'));
  await expect.poll(start).toBe(true);
  await expect
    .poll(() => page.locator('.app__main').evaluate((el) => Math.abs(el.scrollTop)))
    .toBeLessThanOrEqual(1);
  await finish();
  await continueWith(8);
  expect(await start(), '列表只露空白时仍从下一句开头听').toBe(true);
  await reachable(current);
  await reachable(menu);
  await expect(list).toBeFocused();

  await page.setViewportSize({ width: 568, height: 320 });
  await locateDuringPlayback(page, true);
  await expect(stage).toHaveCount(0);
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await continueWith(9);
  await expect(list.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
  expect(await readableLine(page, 'first'), '跳转中播完后仍能读到选中的原话').toBe(true);
  await expect(list).toBeFocused();
  await expect(page.locator('.feed__new')).toContainText('1 条');
  await reachable(page.locator('.feed__new'));

  await identity.click();
  await expect(card).toBeFocused();
  await list.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await finish();
  await expect(stage).toHaveCount(0);
  await expect(list.locator('[data-seq="41"]')).toHaveCount(1);
  await paint(page);
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await expect(list).toBeFocused();
  expect(await readableLine(page, 'first'), '身份开着翻读时播完也不丢正文').toBe(true);
  await expect(page.locator('.feed__new')).toContainText('2 条');
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  expect(actions).toEqual([]);
}

/** 从舞台直接开菜单时，查旧话同时涉及主区和列表两个滚动位置。 */
export async function locateFromStage({ page }: { page: Page }) {
  await page.setViewportSize({ width: 568, height: 320 });
  const { stage, actions, queueNext } = await openJumpGame(page, undefined, false);
  const list = page.locator('.feed__list');
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  const trigger = page.getByRole('button', { name: /我的身份/ });
  const checkAfterGap = async (seat: 7 | 8) => {
    await expect(stage).toHaveCount(0);
    await expect(list).toBeFocused();
    await expect.poll(() => readableLine(page, 'first')).toBe(true);
    await paint(page);
    queueNext(seat);
    await expect(stage.locator('.voice-stage__speaker strong')).toHaveText(seat + '号');
    await paint(page);
    await expect(list.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
    expect(await readableLine(page, 'first'), '从舞台查原话，下一位开口后首行仍可读').toBe(true);
    await expect(page.locator('.feed__new')).toContainText('1 条');
    await reachable(page.locator('.feed__new'));
    await expect(list).toBeFocused();
  };

  await reachable(menu);
  expect(await firstGlyph(stage.locator('.voice-stage__text'))).toBe(true);
  expect(await readableLine(page, 'first')).toBe(false);
  await locateDuringPlayback(page, true, 'stage');
  await checkAfterGap(7);

  // 之前收起了记录，又打开身份。查原话应展开公开页，下一句不抢回台词。
  await page.setViewportSize({ width: 360, height: 420 });
  await list.press('End');
  await expect(page.locator('.feed__new')).toHaveCount(0);
  await page.getByRole('button', { name: '收起记录' }).click();
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await reachable(menu);
  await menu.press('Enter');
  await page.getByRole('tab', { name: '公开事件' }).click();
  const link = page.getByRole('button', { name: /2 号放弃遗言/ });
  await link.evaluate((el) => {
    el.addEventListener(
      'click',
      () => requestAnimationFrame(() => Reflect.get(window, '__finishVoice')()),
      { once: true },
    );
  });
  await link.press('Enter');
  await checkAfterGap(8);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  expect(actions).toEqual([]);

  // 语音已排好队时不会出现空档。短句直接换长句，也不能把原话挤出列表。
  await page.setViewportSize({ width: 720, height: 435 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const queued = await openJumpGame(page, undefined, 'short-first');
  await menu.click();
  await page.getByRole('tab', { name: '公开事件' }).click();
  await link.click();
  await expect(list).toBeFocused();
  await page.evaluate(() => Reflect.get(window, '__finishVoice')());
  await expect(queued.stage).toHaveAttribute('data-seq', '39');
  await paint(page);
  expect(await readableLine(page, 'first'), '排队直接换人后仍能读到原话').toBe(true);
  await expect(page.locator('.feed__new')).toContainText('1 条');
  expect(queued.actions).toEqual([]);
}
