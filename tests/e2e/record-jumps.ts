import { expect, type Page } from '@playwright/test';
import { dismissResultModal } from './helpers';
import { playBatch } from './playback-keys';
import { reachable, readableLine } from './readable-history';

async function jump(page: Page, label: RegExp) {
  await page.getByRole('button', { name: '菜单（ESC）' }).click();
  await page.getByRole('tab', { name: '公开事件' }).click();
  const link = page.getByRole('button', { name: label });
  await expect(link).toBeEnabled();
  await link.click();
  await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
}

/** 真实结算，同一段话既是唯一的白天发言，也是出局时的遗言。 */
export async function findLastWords({ page }: { page: Page }) {
  const { sheriffSignupTrace, skipSheriffElection } = await import('../fixtures/sheriff');
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { project } = await import('../../src/server/project');
  const signup = sheriffSignupTrace({ seed: 13 });
  const day = skipSheriffElection(signup.state);
  const events = [...signup.events, ...day.events];
  let state = day.state;
  const act = (action: Parameters<typeof step>[1]) => {
    const result = step(state, action);
    state = result.state;
    events.push(...result.events);
  };
  const words = { type: 'SPEECH', seat: 3, text: '我先过。' } as const;
  for (let n = 0; n < 9 && state.phase === 'DAY_SPEECH'; n++) {
    const seat = currentSpeaker(state);
    if (seat === undefined) throw new Error('缺少轮次');
    act(seat === 3 ? { ...words, ts: 300 + n } : { type: 'SPEECH_SKIP', seat, ts: 300 + n });
  }
  for (const { seat, alive } of state.seats) {
    if (alive) act({ type: 'VOTE', seat, target: seat === 3 ? 'abstain' : 3, ts: 400 + seat });
  }
  expect(state.phase).toBe('DAY_LAST_WORDS');
  act({ ...words, ts: 500 });
  const view = project({ state, events, observer: 1, pending: null });
  const records = view.publicEvents.filter((e) => e.type === 'SPEECH' || e.type === 'LAST_WORDS');
  expect(records.map((e) => e.seq)).toEqual([35, 57]);
  const game = state.gameId;
  await page.route('**/api/games/' + game + '**', (route) =>
    route
      .request()
      .url()
      .endsWith('/' + game)
      ? route.fulfill({ json: { view, seed: 13, version: state.seq, ai: { mode: 'scripted' } } })
      : route.fulfill({ status: 204 }),
  );
  await page.goto('/?game=' + game);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await expect(page.locator('.feed__text')).toHaveText([words.text, words.text]);
  for (const [label, seq] of [
    [/3 号遗言/, 57],
    [/3 号被放逐/, 35],
    [/2 号放弃遗言/, 35],
  ] as const) {
    await page.getByRole('button', { name: '收起记录' }).click();
    await jump(page, label);
    const target = page.locator('.feed__line--highlight');
    await expect(target).toHaveAttribute('data-seq', String(seq));
    await expect(target.locator('.feed__tag')).toHaveCount(seq === 57 ? 1 : 0);
    await expect.poll(() => readableLine(page, seq === 57 ? 'last' : 'first')).toBe(true);
  }
}

export async function findDuringSpeech({ page }: { page: Page }) {
  const { stage, actions } = await playBatch(page, false);
  const speaker = stage.locator('.voice-stage__speaker strong');
  const surface = stage.locator('.galgame-stage__surface');
  const target = page.locator('.feed__line--highlight');
  await page.getByRole('button', { name: '收起记录' }).click();
  await stage.locator('.voice-stage__text').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await jump(page, /8 号出局/);
  await expect(surface).toBeFocused();
  await expect(stage).toHaveAttribute('data-seq', '2');
  await expect(stage).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.feed__line')).toHaveCount(0);
  expect(await stage.locator('.voice-stage__text').evaluate((el) => el.scrollTop)).toBe(0);
  await expect(speaker).toHaveText('2号');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await jump(page, /1 号投 2 号/);
  await expect(target).toHaveAttribute('data-seq', '7');
  await expect(target).toContainText('这是第6句。');
  await expect(page.locator('.feed__line')).toHaveCount(1);
  await expect(speaker).toHaveText('2号');
  await expect(stage).toContainText('还有 5 条');
  await reachable(target.locator('.feed__text'));
  await stage.getByRole('button', { name: '快进本轮' }).click();
  await expect(page.locator('.feed__line')).toHaveCount(6);
  await expect(target).toHaveAttribute('data-seq', '7');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await jump(page, /8 号出局/);
  await expect(target).toHaveAttribute('data-seq', '2');
  await expect.poll(() => readableLine(page, 'any')).toBe(true);
  expect(actions).toEqual([]);
}
