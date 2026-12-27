import { expect, test, type Locator, type Page } from '@playwright/test';
import type { GameViewResponse } from '../../src/client/api';
import { dismissResultModal } from './helpers';
import { verifyJournalSourceLookup } from './observatory-source';
import { reachable, readableLine } from './readable-history';
import { installSpeech } from './speech-fixture';

// 每例独立投影和浏览器内受控播报，不接管系统语音或共享牌局。
test.describe.configure({ mode: 'parallel' });
const privateLine = '只写在本机的判断-036';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const notes = (page: Page) => page.getByRole('textbox', { name: '本局笔记' });
const history = (page: Page) => page.getByRole('list', { name: '公开发言记录' });
const top = (list: Locator) => list.evaluate((el) => el.scrollTop);
const finish = (page: Page) =>
  page.evaluate(() => (window as unknown as { __finishVoice(): void }).__finishVoice());

async function table(page: Page, afterVote?: '短句' | '300 字') {
  const { observatoryRound } = await import('../fixtures/observatory');
  const round = observatoryRound(13, afterVote === '300 字');
  function exile() {
    let verdict = round.vote;
    for (const seat of round.vote.view.aliveSeats)
      verdict = round.cast({ type: 'VOTE', seat, target: seat === 4 ? 2 : 4, ts: 400 + seat });
    expect(verdict.view.phase).toBe('DAY_LAST_WORDS');
    return verdict;
  }
  await installSpeech(page, false);
  let frame = afterVote ? exile() : round.before;
  const leaked: string[] = [];
  const actions: string[] = [];
  const status: string[] = [];
  page.on('request', (req) => {
    if (
      decodeURIComponent(req.url()).includes(privateLine) ||
      req.postData()?.includes(privateLine)
    )
      leaked.push(req.url());
  });
  await page.route('**/api/games/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (/^\/api\/games\/[^/]+$/.test(path) && req.method() === 'GET')
      return route.fulfill({ json: frame });
    if (path.endsWith('/actions')) actions.push(req.postData() ?? '');
    if (path.endsWith('/turn')) status.push((req.postDataJSON() as { status: string }).status);
    return route.fulfill({ status: 204 });
  });
  async function visit(id: string) {
    await page.goto('/?game=' + id);
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
  }
  await visit(round.gameId);
  return {
    ...round,
    exile,
    visit,
    next: (view: GameViewResponse) => {
      frame = view;
    },
    status,
    verify() {
      expect(actions).toEqual([]);
      expect(leaked).toEqual([]);
    },
  };
}

async function voteEnd(votes: Locator) {
  await votes.press('End');
  await expect
    .poll(() =>
      votes.evaluate(
        (el) => el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2,
      ),
    )
    .toBe(true);
  return top(votes);
}

for (const width of [1024, 1366]) {
  test('手账 · 桌面 ' + width + ' · 两种票型、舞台与历史、笔记隔离', async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    const game = await table(page);
    const { cast, id, text } = game;
    const shelf = page.getByRole('complementary', { name: '手账' });
    const stage = page.locator('.playfield');
    const a = await stage.boundingBox();
    const b = await shelf.boundingBox();
    if (!a || !b) throw Error('缺少舞台或手账');
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(12);
    const lines = history(page);
    await lines.press('Home');
    await expect.poll(() => readableLine(page, 'first')).toBe(true);
    await tab(page, '笔记').click();
    await notes(page).fill(privateLine);
    await button(page, '菜单（ESC）').click();
    await tab(page, '记事板').click();
    const shared = page.getByRole('textbox', { name: '记事板内容' });
    await expect(shared).toHaveValue(privateLine);
    await shared.fill(privateLine + '，先听完');
    await page.keyboard.press('Escape');
    await expect(notes(page)).toHaveValue(privateLine + '，先听完');
    await tab(page, '发言记录').click();
    expect(await top(lines)).toBe(0);
    await expect.poll(() => readableLine(page, 'first')).toBe(true);

    // 沿真实行动走到警长被放逐。从同次轮询看到归票原话和唱票，不快进。
    game.next(game.exile());
    const player = page.locator('.galgame-stage[data-seq="' + id + '"]');
    await expect(player).toBeVisible();
    await dismissResultModal(page);
    await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true);
    await tab(page, '票型').click();
    const votes = page.getByRole('list', { name: '公开票型' });
    await expect(votes.getByRole('listitem')).toHaveCount(1);
    await expect(votes).toContainText('1 号投 4 号');
    const source = button(page, '查看原话');
    await source.click();
    await expect(player).toHaveAttribute('aria-current', 'true');
    await expect(player.locator('.galgame-stage__surface')).toBeFocused();
    await expect(player.locator('.voice-stage__text')).toContainText(text);
    await expect(page.getByText(text)).toHaveCount(1);
    await expect(page.locator('.feed__line[data-seq="' + id + '"]')).toHaveCount(0);
    await button(page, '返回票型').click();
    await expect(source).toBeFocused();
    await finish(page);
    await expect(player).toHaveCount(0);
    // 让票型页真正发生滚动，确保返回时不是从顶部重新开始。
    await page.setViewportSize({ width, height: 406 });
    const previous = await voteEnd(votes);
    await reachable(source);
    await source.click();
    const found = page.locator('.feed__line--highlight');
    await expect(found).toHaveAttribute('data-seq', String(id));
    await expect(found).toContainText(text);
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await button(page, '返回票型').click();
    await expect(tab(page, '票型')).toHaveAttribute('aria-selected', 'true');
    await expect(source).toBeFocused();
    expect(await top(votes)).toBe(previous);
    await page.setViewportSize({ width, height: 768 });

    cast({ type: 'SPEECH', seat: 4, text: '把警徽交给二号', ts: 430 });
    game.next(cast({ type: 'BADGE_TRANSFER', seat: 4, target: 2, ts: 440 }));
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
    await tab(page, '笔记').click();
    await expect(notes(page)).toHaveValue(privateLine + '，先听完');
    await button(page, '菜单（ESC）').click();
    await tab(page, '公开事件').click();
    const menu = page.getByRole('dialog', { name: '游戏菜单' });
    for (const detail of [
      '上警',
      '首夜遗言',
      '放弃遗言',
      '4 号遗言：把警徽交给二号',
      '4 号把警徽交给 2 号',
    ]) {
      await expect(menu).toContainText(detail);
    }
    await page.keyboard.press('Escape');

    // 换局，模拟旧警长选举只留票、此前的发言均已缺失。
    const { ballotRounds } = await import('../fixtures/ballot-rounds');
    const { pk } = ballotRounds(true);
    const gameId = 'other-journal-game';
    game.next({
      ...pk,
      view: {
        ...pk.view,
        publicEvents: pk.view.publicEvents
          .filter((e) => e.type !== 'SHERIFF_SPEECH')
          .map((e) => ({ ...e, gameId })),
        privateEvents: pk.view.privateEvents.map((e) => ({ ...e, gameId })),
      },
    });
    await game.visit(gameId);
    await tab(page, '笔记').click();
    await expect(notes(page)).toHaveValue('');
    await tab(page, '票型').click();
    await expect(votes).toContainText('警长投票');
    await expect(votes.getByRole('listitem')).toHaveCount(1);
    await expect(button(page, '没有更早的公开发言')).toBeDisabled();
    game.verify();
  });
}

test.describe('手机手账', () => {
  test.use({ hasTouch: true });
  for (const [sample, widths] of [
    ['短句', [360, 390, 479, 480, 568]],
    ['300 字', [360, 568]],
  ] as const) {
    test('极短屏从票型查原话再返回 · ' + sample, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 320 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const game = await table(page, sample);
      await button(page, '展开记录').tap();
      await tab(page, '票型').tap();
      const votes = page.getByRole('list', { name: '公开票型' });
      const source = button(page, '查看原话');
      const back = button(page, '返回票型');
      for (const width of widths) {
        await page.setViewportSize({ width, height: 320 });
        const previous = await voteEnd(votes);
        await reachable(source);
        await source.tap();
        const found = page.locator('.feed__line--highlight');
        await expect(found).toHaveAttribute('data-seq', String(game.id));
        await expect(found).toContainText(game.text);
        await expect(history(page)).toBeFocused();
        await expect
          .poll(() => readableLine(page, sample === '短句' ? 'last' : 'any'), {
            message: width + 'px 跳转后直接读到原话',
          })
          .toBe(true);
        await page.keyboard.press('End');
        await expect.poll(() => readableLine(page, 'last')).toBe(true);
        for (const control of [
          back,
          button(page, '收起记录'),
          ...['发言记录', '票型', '笔记', '公开发言'].map((label) => tab(page, label)),
          page.getByRole('tab', { name: /狼队讨论/ }),
        ]) {
          await reachable(control);
          const box = await control.boundingBox();
          expect(box?.width).toBeGreaterThanOrEqual(44);
          expect(box?.height).toBeGreaterThanOrEqual(44);
        }
        await back.tap();
        await expect(source).toBeFocused();
        await reachable(source);
        expect(await top(votes)).toBe(previous);
      }
      game.verify();
    });
  }
  for (const size of [
    { width: 360, height: 640 },
    { width: 390, height: 844 },
    { width: 1023, height: 720 },
  ]) {
    test('展开时进入投票仍能接着写和看余时 · ' + size.width, async ({ page }) => {
      if (size.width === 360) await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize(size);
      const game = await table(page);
      const open = button(page, '展开记录');
      const fold = button(page, '收起记录');
      const amount = page.getByRole('timer');
      const seconds = async () => Number((await amount.innerText()).match(/\d+/)?.[0]);
      await reachable(open);
      await page.getByRole('button', { name: /我的身份/ }).tap();
      await open.tap();
      await expect(tab(page, '发言记录')).toBeFocused();
      await expect.poll(() => readableLine(page, 'last')).toBe(true);
      const lines = history(page);
      await lines.press('Home');
      await tab(page, '笔记').tap();
      const box = notes(page);
      await box.fill(privateLine);
      await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
      game.next(game.vote);
      const turn = page.locator('.status__turn dd');
      await expect(turn).toContainText('4 号播报中 · 你待接手');
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true);
      await expect(box).toBeFocused();
      await expect(amount).toContainText('120 秒');
      expect(game.status).not.toContain('ready');
      await finish(page);
      await expect(turn).toContainText('请投票');
      await expect.poll(() => game.status).toContain('ready');
      await reachable(turn);
      await reachable(amount);
      await reachable(page.locator('.status__phase dd'));
      await reachable(fold);
      await expect(box).toBeFocused();
      await expect(box).toHaveValue(privateLine);
      expect(
        await box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
      ).toEqual([2, 5]);
      await expect.poll(seconds).toBeLessThan(120);
      const elapsed = await seconds();
      expect(elapsed).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await fold.tap();
      await expect(button(page, '投 2 号')).toBeFocused();
      await button(page, '投 3 号').tap();
      await open.tap();
      await expect(tab(page, '笔记')).toHaveAttribute('aria-selected', 'true');
      await expect(box).toHaveValue(privateLine);
      await tab(page, '发言记录').tap();
      await expect.poll(() => readableLine(page, 'first')).toBe(true);
      expect(await top(lines)).toBe(0);
      await page.keyboard.press('Escape');
      await expect(button(page, '投 3 号')).toBeFocused();
      await expect(button(page, '投 3 号')).toHaveAttribute('aria-pressed', 'true');
      expect(await seconds()).toBeLessThanOrEqual(elapsed);
      expect(game.status.filter((status) => status === 'ready')).toHaveLength(1);
      game.verify();
    });
  }
  test('矮横屏仍能在频道和正文之间阅读', async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 320 });
    const game = await table(page);
    await button(page, '展开记录').tap();
    for (const width of [500, 360, 568, 812]) {
      await page.setViewportSize({ width, height: 320 });
      await reachable(button(page, '收起记录'));
      await reachable(tab(page, '发言记录'));
      await reachable(tab(page, '公开发言'));
      await reachable(page.getByRole('tab', { name: /狼队讨论/ }));
      await expect.poll(() => readableLine(page, 'last')).toBe(true);
    }
    game.verify();
  });
});

test('手账 · 桌面 1024 · CR-032 投前代发直接回看与票型跳回本人同文', async ({ page }) => {
  await verifyJournalSourceLookup(page, 1024);
});
