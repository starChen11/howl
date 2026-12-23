import { expect, test, type Locator, type Page } from '@playwright/test';

import { SubmitActionBodySchema } from '../../src/shared/api';
import { encodeSseFrame } from '../../src/shared/stream';
import { dismissResultModal } from './helpers';
import { reachable } from './readable-history';
import { installSpeech } from './speech-fixture';

// 只使用浏览器内的受控朗读、独立快照和本用例自己的事件流，不占用系统朗读或共享牌局。
test.describe.configure({ mode: 'parallel' });

const SAMPLES = [
  { seed: 13, name: '星璃' },
  { seed: 37, name: '绯樱' },
  { seed: 77, name: '薄荷' },
];
const SIZES = [
  { width: 1366, height: 768 },
  { width: 360, height: 720 },
  { width: 390, height: 844 },
];

async function openRound(page: Page, seed: number, long: boolean) {
  const { observatoryRound } = await import('../fixtures/observatory');
  const { gameId, before, vote, id, text, cast } = observatoryRound(seed, long);
  if (long) expect(text).toHaveLength(300);
  const requests: unknown[] = [];
  let frame = before;
  let streaming = false;
  await installSpeech(page, false);
  await page.route('**/api/games/' + gameId + '**', (route) => {
    const request = route.request();
    const url = request.url();
    if (url.endsWith('/' + gameId)) return route.fulfill({ json: frame });
    if (url.endsWith('/stream') && !streaming) {
      streaming = true;
      // 让逐字部分先到，终稿由下一份投影带来。相同序号的临时行必须消失。
      const body = Array.from(text, (letter) =>
        encodeSseFrame({ type: 'delta', id, seat: 4, text: letter }),
      ).join('');
      return route.fulfill({ contentType: 'text/event-stream', body });
    }
    if (url.endsWith('/actions')) {
      const submitted: unknown = request.postDataJSON();
      requests.push(submitted);
      const body = SubmitActionBodySchema.parse(submitted);
      if (body.action.type !== 'VOTE' || body.expectedVersion !== frame.version)
        throw new Error('预期当前轮的放逐选票');
      frame = cast(body.action);
      return route.fulfill({ json: { version: frame.version, events: frame.view.privateEvents } });
    }
    return route.fulfill({ status: 204 });
  });

  await page.goto('/?game=' + gameId);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  const words = page.locator('.voice-stage__text');
  await expect(words).toContainText(text);
  await expect(page.getByText(text)).toHaveCount(1);
  frame = vote;
  await expect(page.locator('.galgame-stage[data-seq="' + id + '"]')).toBeVisible();
  await expect(words).toContainText(text);
  await expect(page.getByText(text)).toHaveCount(1);
  await expect(page.locator('.feed__line[data-seq="' + id + '"]')).toHaveCount(0);
  await expect(page.locator('.status__facts')).toContainText('4 号播报中 · 你待接手');
  await expect(page.locator('.seat-card--speaking')).toHaveAttribute('data-seat', '4');
  await expect(page.locator('.seat-card--dead')).toHaveAttribute('data-seat', '5');
  await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true);
  return { words, requests, vote, privateEvents: () => frame.view.privateEvents };
}

async function touchTarget(button: Locator) {
  await reachable(button);
  const size = await button.boundingBox();
  expect(size?.height).toBeGreaterThanOrEqual(44);
  expect(size?.width).toBeGreaterThanOrEqual(44);
}

// 检查正文的实际字形，跳过装饰光标。取自身、裁切祖先和视口的交集。
async function visibleLines(words: Locator) {
  return words.evaluate((el) => {
    let top = 0,
      left = 0,
      right = innerWidth,
      bottom = innerHeight;
    for (let p: Element | null = el; p; p = p.parentElement) {
      const r = p.getBoundingClientRect();
      const css = getComputedStyle(p);
      if (css.visibility !== 'visible' || Number(css.opacity) === 0) return null;
      if (css.overflowY !== 'visible') {
        top = Math.max(top, r.top + p.clientTop);
        bottom = Math.min(bottom, r.top + p.clientTop + p.clientHeight);
      }
      if (css.overflowX !== 'visible') {
        left = Math.max(left, r.left + p.clientLeft);
        right = Math.min(right, r.left + p.clientLeft + p.clientWidth);
      }
    }
    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const lines: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || node.parentElement?.closest('[aria-hidden="true"]'))
        continue;
      range.selectNodeContents(node);
      lines.push(...Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0));
    }
    const visible = lines.filter(
      (r) =>
        r.left >= left - 1 &&
        r.right <= right + 1 &&
        r.top >= top - 1 &&
        r.bottom <= bottom + 1 &&
        [r.left + 1, (r.left + r.right) / 2, r.right - 1].every((x) => {
          const hit = document.elementFromPoint(x, (r.top + r.bottom) / 2);
          return el.contains(hit) || (hit !== null && hit === el.closest('button'));
        }),
    );
    return {
      count: new Set(visible.map((r) => Math.round(r.top))).size,
      start: visible.length > 0 && visible[0] === lines[0],
      end: visible.length > 0 && visible.at(-1) === lines.at(-1),
    };
  });
}

async function checkSpeech(page: Page, name: string, words: Locator, long: boolean) {
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage.locator('.voice-stage__speaker')).toContainText(name);
  const image = stage.locator('.char-portrait img');
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('alt', '4号 ' + name + ' 立绘');
  const portrait = await image.boundingBox();
  const strip = await page.locator('.seat-roster').boundingBox();
  const caption = await words.boundingBox();
  if (!strip || !portrait || !caption) throw new Error('缺少头像条、立绘或台词');
  // 先排除上下两层挡住眼睛的情况。帽檐、发梢、表情和视线按 M-7 原图复核。
  expect(portrait.y + portrait.height * 0.25).toBeGreaterThanOrEqual(strip.y + strip.height - 1);
  expect(portrait.y + portrait.height * 0.5).toBeLessThanOrEqual(caption.y + 1);
  const first = await visibleLines(words);
  expect(first?.start).toBe(true);
  if (long) {
    expect(first?.count).toBeGreaterThanOrEqual(2);
    await stage.locator('.galgame-stage__surface').press('End');
    await expect.poll(async () => (await visibleLines(words))?.end).toBe(true);
  } else expect(first?.end).toBe(true);
  for (const label of ['下一条', '快进本轮', '静音', '自动推进']) {
    await touchTarget(stage.getByRole('button', { name: label, exact: true }));
  }
}

for (const { seed, name } of SAMPLES) {
  for (const size of SIZES) {
    for (const length of ['短句', '300字']) {
      test(`观星室 · ${name} · ${size.width} · ${length}`, async ({ page }, info) => {
        const capture = async (phase: string) => {
          const path = info.outputPath(`${name}-${size.width}-${length}-${phase}.png`);
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ path, animations: 'disabled' });
        };
        await page.setViewportSize(size);
        const long = length === '300字';
        const { words, requests, vote, privateEvents } = await openRound(page, seed, long);
        const button = (label: string) => page.getByRole('button', { name: label, exact: true });
        const candidates = page.getByRole('button', { name: /^投 \d+ 号$/ });
        const skip = button('弃权');
        const pick = (seat: number) => button('投 ' + seat + ' 号');
        const confirm = (seat: number) => button('确认投给 ' + seat + ' 号');

        await expect(candidates).toHaveCount(0);
        await expect(skip).toHaveCount(0);
        await page
          .locator('.galgame-stage .char-portrait img')
          .evaluate((img: HTMLImageElement) => img.decode());
        await capture('01-归票');
        await checkSpeech(page, name, words, long);
        expect(requests).toEqual([]);
        await page.evaluate(() => (window as unknown as { __finishVoice(): void }).__finishVoice());
        await expect(words).toHaveCount(0);
        await expect(candidates).toHaveCount(7);
        await expect(skip).toBeEnabled();
        await capture('02-开始投票');
        await touchTarget(skip);
        await expect(page.locator('.target-picker__confirm')).toBeDisabled();
        for (const seat of [2, 3, 4, 6, 7, 8, 9]) await touchTarget(pick(seat));
        expect(requests).toEqual([]);

        await pick(3).click();
        await expect(pick(3)).toHaveAttribute('aria-pressed', 'true');
        await expect(confirm(3)).toBeEnabled();
        await capture('03-选中三号');
        await touchTarget(confirm(3));
        await touchTarget(skip);
        expect(requests).toEqual([]);
        await pick(8).click();
        await expect(pick(3)).toHaveAttribute('aria-pressed', 'false');
        await expect(pick(8)).toHaveAttribute('aria-pressed', 'true');
        await expect(confirm(8)).toBeEnabled();
        await touchTarget(confirm(8));
        expect(requests).toEqual([]);
        await confirm(8).click();
        await expect(page.getByRole('region', { name: '投票回执' })).toContainText('已投给 8 号');
        expect(requests).toEqual([
          {
            expectedVersion: vote.version,
            action: { type: 'VOTE', seat: 1, target: 8, ts: expect.any(Number) },
          },
        ]);
        expect(privateEvents().filter((event) => event.type === 'VOTE_CAST')).toMatchObject([
          { visibleTo: 'self:1', payload: { seat: 1, target: 8 } },
        ]);
      });
    }
  }
}

for (const [layer, pattern] of [
  ['头像', '**/characters/avatar-*.webp'],
  ['立绘', '**/characters/portrait-*.webp'],
  ['场景', '**/observatory/day.webp'],
] as const) {
  test('观星室 · 单层缺图仍能选人和投票 · ' + layer, async ({ page }, info) => {
    let failed = 0;
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(pattern, (route) => {
      failed++;
      return route.abort();
    });
    const { words, requests } = await openRound(page, 13, false);
    await expect.poll(() => failed).toBeGreaterThan(0);
    await expect(page.locator('.seat-roster .seat-card')).toHaveCount(9);
    if (layer === '头像')
      await expect(page.locator('.seat-roster .char-avatar__fallback')).toHaveCount(9);
    if (layer === '立绘')
      await expect(page.locator('.char-portrait__fallback')).toContainText('4号星璃');
    await expect(page.locator('.voice-stage__speaker')).toContainText('星璃');
    expect((await visibleLines(words))?.end).toBe(true);
    await page.screenshot({
      path: info.outputPath('缺图-1366-' + layer + '.png'),
      animations: 'disabled',
    });
    await page.getByRole('button', { name: '下一条', exact: true }).press('Enter');
    const card = page.getByRole('button', { name: '投 3 号', exact: true });
    await touchTarget(card);
    await card.press('Space');
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(requests).toEqual([]);
    const submit = page.getByRole('button', { name: '确认投给 3 号' });
    await touchTarget(submit);
    await submit.press('Enter');
    await expect(page.getByRole('region', { name: '投票回执' })).toContainText('已投给 3 号');
    expect(requests).toHaveLength(1);
  });
}
