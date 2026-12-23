import { expect, type Locator, type Page } from '@playwright/test';
import { checkKeyboardFocus, tabTo } from './action-keys';
import { openChannels } from './channel-history';
import { activeSpeech, paint } from './mobile-reading';
import { enterJournal, leaveJournal, reachable, readableLine } from './readable-history';

/** 不借助定位器重滚主栏。检查焦点轮廓、实际命中位置和当前正文。 */
async function focusedLine(page: Page, target: Locator, edge: 'first' | 'last' | 'any') {
  await paint(page);
  await checkKeyboardFocus(target);
  await reachable(target);
  const clipped = await target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    let past = Math.max(-box.top, box.bottom - innerHeight, -box.left, box.right - innerWidth);
    for (let p = el.parentElement; p; p = p.parentElement) {
      const rect = p.getBoundingClientRect();
      if (getComputedStyle(p).overflowY !== 'visible') {
        const top = rect.top + p.clientTop;
        past = Math.max(past, top - box.top, box.bottom - top - p.clientHeight);
      }
      if (getComputedStyle(p).overflowX !== 'visible') {
        const left = rect.left + p.clientLeft;
        past = Math.max(past, left - box.left, box.right - left - p.clientWidth);
      }
    }
    return past + ring;
  });
  expect(clipped, '焦点轮廓不能被主栏裁掉').toBeLessThanOrEqual(1);
  expect(await readableLine(page, edge), '焦点操作后能直接读原话 ' + edge).toBe(true);
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
}

async function goToEdge(page: Page, list: Locator, edge: 'first' | 'last') {
  await expect(list).toBeFocused();
  await page.keyboard.press(edge === 'last' ? 'End' : 'Home');
  await expect
    .poll(
      () =>
        list.evaluate(
          (el, end) =>
            end ? Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) : el.scrollTop,
          edge === 'last',
        ),
      { intervals: [16, 32, 50] },
    )
    .toBeLessThanOrEqual(1);
}

export async function readChannelsByKey({ page }: { page: Page }) {
  for (const mode of ['speech', 'vote'] as const) {
    const speech = mode === 'speech';
    const key = speech ? 'Enter' : 'Space';
    await page.setViewportSize(speech ? { width: 720, height: 360 } : { width: 568, height: 320 });
    const { list, chat, publicTab } = await openChannels(page, mode);
    const start = speech ? page.locator('#speech') : page.getByRole('button', { name: '投 2 号' });
    if (speech) await start.fill('我再看一眼前面的发言。');
    await start.focus();
    await enterJournal(page, key);
    await tabTo(page, list);
    for (const edge of ['last', 'first'] as const) {
      await goToEdge(page, list, edge);
      await paint(page);
      await leaveJournal(page, key);
      await focusedLine(page, await enterJournal(page, key), edge);
      await tabTo(page, publicTab);
      await page.keyboard.press(key);
      await focusedLine(page, publicTab, edge);
      await page.keyboard.press('Tab');
      await page.keyboard.press(key);
      await expect(chat).toHaveAttribute('aria-selected', 'true');
      await focusedLine(page, chat, 'any');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press(key);
      await expect(publicTab).toHaveAttribute('aria-selected', 'true');
      await focusedLine(page, publicTab, edge);
      await tabTo(page, list);
      await focusedLine(page, list, edge);
      await goToEdge(page, list, edge);
      await focusedLine(page, list, edge);
    }
    await leaveJournal(page, key);
    if (speech) await expect(start).toHaveValue('我再看一眼前面的发言。');
    else await expect(page.getByRole('button', { name: /^确认投给/ })).toHaveCount(0);
  }
}

async function prepareReading(page: Page, mode: 'speech' | 'vote', reconnecting: boolean) {
  const records = await openChannels(page, mode, reconnecting);
  const draft = '我再核对一次。';
  const speech = mode === 'speech';
  const start = speech ? page.locator('#speech') : page.getByRole('button', { name: '投 2 号' });
  if (speech) await start.fill(draft);
  else await start.click();
  await start.focus();
  return {
    ...records,
    async checkChoice() {
      if (speech) await expect(start).toHaveValue(draft);
      else {
        await expect(start).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByRole('button', { name: '确认投给 2 号' })).toBeEnabled();
      }
    },
  };
}

export async function readSyncByKey({ page }: { page: Page }) {
  for (const mode of ['speech', 'vote'] as const) {
    await page.setViewportSize({ width: 640, height: 360 });
    const { list, chat, publicTab, checkChoice } = await prepareReading(page, mode, true);
    const sync = page.locator('.feed__thinking--error');
    await expect(sync).toContainText('正在自动同步最新发言');
    await enterJournal(page);
    await tabTo(page, list);
    const readBoth = async () => {
      for (const edge of ['first', 'last'] as const) {
        await goToEdge(page, list, edge);
        await focusedLine(page, list, edge);
        await reachable(sync);
        if (mode === 'vote' && (await publicTab.getAttribute('aria-selected')) === 'true') {
          const lines = list.locator('.feed__line');
          const row = edge === 'first' ? lines.first() : lines.last();
          if (edge === 'first') await reachable(row.getByText('竞选发言'));
          await reachable(row.locator('.feed__seat'));
          await reachable(row.locator('.feed__degraded'));
        }
      }
    };
    for (const [width, height] of [
      [640, 360],
      [540, 320],
      [539, 360],
      [512, 320],
      [568, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      await readBoth();
      await reachable(page.locator('.app__menu-btn'));
      await leaveJournal(page);
      await reachable(sync);
      await checkChoice();
      await focusedLine(page, await enterJournal(page), 'last');
      for (const tab of [chat, publicTab]) {
        await tabTo(page, tab, tab === chat ? 'Tab' : 'Shift+Tab');
        await page.keyboard.press('Enter');
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await tabTo(page, list);
        await readBoth();
      }
    }
    // 最矮的单列窗口，讨论和底部提交按钮都能用键盘访问。
    await page.setViewportSize({ width: 360, height: 320 });
    await readBoth();
    await leaveJournal(page);
    const submit = page.getByRole('button', {
      name: mode === 'speech' ? '发言' : '确认投给 2 号',
      exact: true,
    });
    await tabTo(page, submit);
    await paint(page);
    await reachable(submit);
    await checkChoice();
    await page.setViewportSize({ width: 568, height: 320 });
    const id = page.locator('.status__id-btn');
    await tabTo(page, id, 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(id).toHaveAttribute('aria-expanded', 'true');
    await enterJournal(page);
    await tabTo(page, list);
    const sizes: [number, number][] = [
      [539, 360],
      [512, 320],
      [568, 320],
    ];
    if (mode === 'vote') sizes.push([360, 640]);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await readBoth();
    }
    await expect(id).toHaveAttribute('aria-expanded', 'false');
    await leaveJournal(page);
    await checkChoice();
    if (mode === 'vote') {
      await enterJournal(page);
      await tabTo(page, publicTab);
      await page.keyboard.press('Enter');
      await expect(id).toHaveAttribute('aria-expanded', 'false');
      await page.setViewportSize({ width: 568, height: 320 });
      await leaveJournal(page);
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: '设置' }).click();
      await page.getByRole('checkbox', { name: '语音播报', exact: true }).click();
      await page.keyboard.press('Escape');
      await reachable(page.getByRole('button', { name: '开启语音' }));
      await reachable(sync);
      await enterJournal(page);
      await reachable(list);
      expect(await readableLine(page, 'last')).toBe(true);
      await leaveJournal(page);
      await checkChoice();
    }
  }
}

export async function readWithIdentityByKey({ page }: { page: Page }) {
  for (const mode of ['speech', 'vote'] as const) {
    await page.setViewportSize({ width: 360, height: 568 });
    const { list, checkChoice } = await prepareReading(page, mode, false);
    const id = page.locator('.status__id-btn');
    await tabTo(page, id, 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(id).toHaveAttribute('aria-expanded', 'true');
    for (const [width, height] of [
      [360, 568],
      [375, 639],
      [360, 640],
      [720, 360],
    ] as const) {
      await page.setViewportSize({ width, height });
      await enterJournal(page);
      await tabTo(page, list);
      for (const edge of ['last', 'first'] as const) {
        await goToEdge(page, list, edge);
        await focusedLine(page, list, edge);
        await expect(id).toHaveAttribute('aria-expanded', 'false');
      }
      await leaveJournal(page);
      await checkChoice();
      await tabTo(page, id, 'Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(id).toHaveAttribute('aria-expanded', 'true');
    }
  }
}

export async function readNewByKey({ page }: { page: Page }) {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined }),
  );
  await page.setViewportSize({ width: 720, height: 360 });
  const { list, latest, finishSpeaking } = await openChannels(page, 'arriving');
  await expect(page.locator('.feed__text')).toHaveCount(5);
  await enterJournal(page);
  await tabTo(page, list);
  await goToEdge(page, list, 'first');
  await paint(page);
  // 朗读不可用时，同批事件不能先挂上提示、撤回播报、再重建提示。
  const arrivals = await page.locator('.feed__head').evaluateHandle((header) => {
    const state = { shown: 0 };
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node instanceof Element && node.classList.contains('feed__new')) state.shown++;
        }
      }
    });
    observer.observe(header, { childList: true });
    return { state, observer };
  });
  const offsets = () =>
    page.evaluate(() => [scrollY, document.querySelector('.app__main')?.scrollTop]);
  const before = await offsets();
  finishSpeaking();
  await expect(latest).toContainText('2 条');
  await expect(page.locator('#speech')).toBeAttached();
  await paint(page);
  const count = await arrivals.evaluate(({ state, observer }) => {
    observer.disconnect();
    return state.shown;
  });
  expect(count, '同批新发言只显示一次提醒').toBe(1);
  await expect(list).toBeFocused();
  await focusedLine(page, list, 'first');
  expect(await offsets()).toEqual(before);
  await reachable(latest);
  await tabTo(page, latest, 'Shift+Tab');
  await checkKeyboardFocus(latest);
  await page.keyboard.press('Space');
  await expect(latest).toHaveCount(0);
  await focusedLine(page, list, 'last');
  for (const edge of ['first', 'last'] as const) {
    await goToEdge(page, list, edge);
    await focusedLine(page, list, edge);
  }
  await leaveJournal(page);
  await expect(page.locator('#speech')).toBeVisible();
}

export async function visibleLetter(words: Locator, last: boolean) {
  return words.evaluate((el, end) => {
    const node = el.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    const range = document.createRange();
    const i = end ? (node.textContent?.length ?? 0) - 1 : 0;
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const letter = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return (
      letter.height > 0 &&
      letter.top >= box.top - 1 &&
      letter.bottom <= box.bottom + 1 &&
      [letter.top + 1, letter.bottom - 1].every((y) =>
        el.contains(document.elementFromPoint(letter.x + letter.width / 2, y)),
      )
    );
  }, last);
}

export async function readWords(page: Page, words: Locator, focus: Locator) {
  const offset = () => words.evaluate((el) => el.scrollTop);
  await expect(focus).toBeFocused();
  await page.keyboard.press('Home');
  await expect.poll(() => visibleLetter(words, false)).toBe(true);
  expect(await visibleLetter(words, true)).toBe(false);
  await page.keyboard.press('ArrowDown');
  await expect.poll(offset).toBeGreaterThan(0);
  const line = await offset();
  await page.keyboard.press('PageDown');
  await expect.poll(offset).toBeGreaterThan(line);
  await page.keyboard.press('End');
  await expect.poll(() => visibleLetter(words, true)).toBe(true);
  const end = await offset();
  await page.keyboard.press('ArrowUp');
  await expect.poll(offset).toBeLessThan(end);
  const up = await offset();
  await page.keyboard.press('PageUp');
  await expect.poll(offset).toBeLessThan(up);
  await page.keyboard.press('Home');
  await expect.poll(() => visibleLetter(words, false)).toBe(true);
  await expect(focus).toBeFocused();
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
}

export async function readStageByKey({ page }: { page: Page }) {
  const receipts: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/long-speech/voice') && request.method() === 'POST') {
      const { status, seq } = request.postDataJSON() as { status: string; seq: number };
      receipts.push(status + '-' + seq);
    }
  });
  const { stage, emit } = await activeSpeech(page);
  await expect.poll(() => receipts).toContain('playing-3');
  const start = receipts.indexOf('playing-3');
  const words = stage.locator('.galgame-stage__text');
  const surface = stage.locator('.galgame-stage__surface');
  for (const [width, height] of [
    [1024, 600],
    [720, 360],
    [360, 720],
  ] as const) {
    await page.setViewportSize({ width, height });
    await paint(page);
    await surface.focus();
    await readWords(page, words, surface);
    await expect(stage).toContainText('3号');
    await expect(page.locator('.feed__text')).toHaveCount(1);
  }
  expect(receipts.slice(start).every((r) => r === 'playing-3')).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => receipts.slice(start)).toContain('played-0');
  await expect(surface).toHaveCount(0);
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('test-stream', {
        detail: JSON.stringify({
          type: 'delta',
          seat: 4,
          id: 4,
          text: '我听完了前面的发言，发现其中的两个问题。'.repeat(11),
        }),
      }),
    );
  });
  await expect(stage).toContainText('实时发言');
  await stage.getByRole('button').first().focus();
  await page.keyboard.press('Shift+Tab');
  await readWords(page, words, words);
  await emit('done');
  await expect(stage).toHaveCount(0);
  await checkKeyboardFocus(page.locator('.app__menu-btn'));
}
