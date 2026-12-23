import { expect, type Page } from '@playwright/test';
import { openChannels } from './channel-history';
import { checkCardText } from './action-keys';
import { openJournal, closeJournal, reachable, readableLine } from './readable-history';
import { installSpeech } from './speech-fixture';
import { dismissResultModal } from './helpers';

export const readingSizes = [
  { width: 360, height: 720 },
  { width: 1280, height: 800 },
];

export async function readThroughHandoff({ page }: { page: Page }) {
  await installSpeech(page, false);
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  const expand = page.getByRole('button', { name: /展开记录/ });
  const close = page.getByRole('button', { name: '收起记录' });
  const words = page.getByRole('textbox', { name: '你的发言' });
  const stage = page.getByRole('region', { name: '当前发言' });
  const voiceCount = () => page.evaluate(() => Reflect.get(window, '__voiceCount'));
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/actions')) calls.push(request.method());
  });
  for (const size of readingSizes) {
    await page.setViewportSize(size);
    const batch = await openChannels(page, 'arriving');
    await openJournal(page);
    await close.click();
    batch.addSpeech();
    await stage.getByRole('button', { name: '快进本轮' }).click();
    await reachable(expand);
    batch.finishSpeaking();
    await stage.getByRole('button', { name: '静音' }).click();
    await expect(words).toBeVisible();
    await words.fill('草稿还要想一想。');
    await reachable(expand);
    await page.getByRole('button', { name: '开启语音' }).click();
    await reachable(expand);
    await expand.click();
    await expect(batch.list.locator('.feed__line')).toHaveCount(7);
    expect(await voiceCount()).toBe(2);
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await closeJournal(page);
    await expect(words).toHaveValue('草稿还要想一想。');

    const { list, top, latest, finishSpeaking, addSpeech } = await openChannels(page, 'arriving');
    await menu.click();
    await page.getByRole('tab', { name: '设置' }).click();
    await page.getByRole('checkbox', { name: '语音播报', exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await openJournal(page);
    await list.press('Home');
    await expect.poll(top).toBe(0);
    await expect.poll(() => readableLine(page, 'first')).toBe(true);
    await menu.click();
    await page.getByRole('tab', { name: '记事板' }).click();
    const notes = page.getByRole('textbox', { name: '记事板内容' });
    await notes.fill('7号先发言，我要看原文。');
    await notes.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(2, 6));
    const position = () =>
      notes.evaluate((n: HTMLTextAreaElement) => [
        n.selectionStart,
        n.selectionEnd,
        n.value,
        scrollX,
        scrollY,
        document.querySelector('.app__main')?.scrollTop,
      ]);
    const before = await position();
    addSpeech();
    await expect(latest).toContainText('1 条');
    expect(await position()).toEqual(before);
    finishSpeaking();
    await expect(latest).toContainText('2 条');
    await expect(notes).toBeFocused();
    expect(await position()).toEqual(before);
    await page.keyboard.press('Escape');
    expect(await top()).toBe(0);
    await closeJournal(page);
    await expect(words).toBeVisible();
    await words.fill('我再确认一下。');
    await openJournal(page);
    expect(await top()).toBe(0);
    await reachable(latest);
    await latest.click();
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await expect(latest).toHaveCount(0);
    await closeJournal(page);
    await expect(words).toHaveValue('我再确认一下。');
    expect(await voiceCount()).toBe(0);
  }
  expect(calls).toEqual([]);
}

/** 只注入本人视图。连续两次到达公共消息，身份卡和列表各自保留自己的位置。 */
export async function checkPrivateClue({ page }: { page: Page }) {
  const { ballotRounds } = await import('../fixtures/ballot-rounds');
  const { gameId, initial } = ballotRounds(false);
  const view = {
    ...initial.view,
    day: 9,
    phase: 'NIGHT',
    self: { ...initial.view.self, role: 'seer' },
    pending: null,
    legalTargets: [],
    publicEvents: [] as typeof initial.view.publicEvents,
    privateEvents: [],
    knowledge: {
      ...initial.view.knowledge,
      checks: Array.from({ length: 8 }, (_, i) => ({
        day: i + 1,
        target: i + 2,
        result: i === 7 ? 'wolf' : 'good',
      })),
    },
  };
  let version = 80;
  await installSpeech(page, false);
  const calls: string[] = [];
  await page.route('**/api/games/' + gameId + '**', (route) => {
    const path = route.request().url();
    if (path.endsWith('/' + gameId))
      return route.fulfill({ json: { view, version, seed: 13, ai: initial.ai } });
    if (path.endsWith('/actions')) calls.push(path);
    return route.fulfill({ status: 204 });
  });
  // 播报出现前后核对同一条结果。短横屏最容易因身份卡变矮而失去末行。
  for (const size of [...readingSizes, { width: 568, height: 320 }]) {
    view.publicEvents = [];
    await page.setViewportSize(size);
    await page.goto('/?game=' + gameId);
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
    const card = page.getByRole('region', { name: '你的身份' });
    const trigger = page.getByRole('button', {
      name: /我的身份.*查验/,
    });
    await reachable(trigger);
    await trigger.click();
    const result = card.locator('.idcard__star-note').last();
    await expect(result).toContainText('查 9 号：狼人');
    await checkCardText(result);
    await expect(card).toBeFocused();
    const top = () => card.evaluate((el) => el.scrollTop);
    const distance = await card.evaluate((el) => el.scrollHeight - el.clientHeight);
    if (size.height === 320) expect(distance).toBeGreaterThan(0);
    expect(Math.abs((await top()) - distance)).toBeLessThanOrEqual(1);
    await reachable(result);
    const before = await top();
    for (const seat of [3, 5] as const) {
      view.publicEvents.push({
        gameId,
        seq: ++version,
        ts: version,
        visibleTo: 'public',
        type: 'SPEECH',
        payload: { seat, text: '公开' + seat },
      });
      await expect(page.locator('.voice-stage__hint')).toContainText(
        '还有 ' + (seat === 3 ? 0 : 1) + ' 条',
      );
      await expect(card).toBeFocused();
      expect(await top()).toBe(before);
      await checkCardText(result);
      for (const area of ['.feed', '.sr-only[role="status"]', '.voice-stage', '.status'])
        await expect(page.locator(area)).not.toContainText('查 9 号');
    }
    await card.press('Home');
    await expect.poll(top).toBe(0);
    await card.press('End');
    await expect.poll(async () => Math.abs((await top()) - distance)).toBeLessThanOrEqual(1);
    await checkCardText(result);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.getByRole('button', { name: '快进本轮' }).click();
    await openJournal(page);
    await expect(page.locator('.feed__text')).toHaveText(['公开3', '公开5']);
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await expect(page.getByRole('tab', { name: /狼队讨论/ })).toHaveCount(0);
  }
  expect(calls).toEqual([]);
}
