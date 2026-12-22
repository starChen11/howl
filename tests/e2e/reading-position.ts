import { expect, type Locator, type Page } from '@playwright/test';
import { openChannels } from './channel-history';
import { paint } from './mobile-reading';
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
      .poll(() =>
        list.evaluate(async (el, previous) => {
          const top = el.scrollTop;
          if (top <= previous || top >= el.scrollHeight - el.clientHeight - 2) return false;
          for (let i = 0; i < 4; i++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          return el.scrollTop === top;
        }, from),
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
