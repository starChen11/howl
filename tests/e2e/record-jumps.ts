import { expect, type Locator, type Page } from '@playwright/test';
import { tabTo } from './action-keys';
import { dismissResultModal } from './helpers';
import { installSpeech } from './speech-fixture';
import { installStream } from './mobile-reading';
import { playBatch } from './playback-keys';
import { openJournal, closeJournal, reachable, readableLine } from './readable-history';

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
  await openJournal(page);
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
  await openJournal(page);
  await closeJournal(page);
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
  await reachable(target.locator('.feed__text'));
  await closeJournal(page);
  await expect(speaker).toHaveText('2号');
  await expect(stage).toContainText('还有 5 条');
  await stage.getByRole('button', { name: '快进本轮' }).click();
  await expect(page.locator('.feed__line')).toHaveCount(6);
  await openJournal(page);
  await expect(target).toHaveAttribute('data-seq', '7');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await jump(page, /8 号出局/);
  await expect(target).toHaveAttribute('data-seq', '2');
  await expect.poll(() => readableLine(page, 'any')).toBe(true);
  expect(actions).toEqual([]);
}

export async function openJumpGame(
  page: Page,
  beforeSpeech?: () => Promise<void>,
  queued: boolean | 'short-first' = true,
) {
  const { sheriffSignupTrace, skipSheriffElection } = await import('../fixtures/sheriff');
  const { step } = await import('../../src/engine/step');
  const { project } = await import('../../src/server/project');
  const signup = sheriffSignupTrace({ seed: 13 });
  const day = skipSheriffElection(signup.state);
  const events = [...signup.events, ...day.events];
  let state = day.state;
  const snap = () => ({
    view: project({ state, events, observer: 1, pending: null }),
    version: state.seq,
    seed: 13,
    ai: { mode: 'scripted' },
  });
  const advance = (seats: readonly (3 | 4 | 5 | 6 | 7 | 8 | 9)[]) => {
    for (const seat of seats) {
      const next = step(state, {
        type: 'SPEECH',
        seat,
        ts: 300 + seat,
        text:
          seat === 3
            ? '第一句是三号发言。'
            : seat === 6 && queued === 'short-first'
              ? '短句。'
              : (seat + ' 号的原话。').repeat(24),
      });
      expect(next.events.some((event) => event.type === 'REJECTED')).toBe(false);
      state = next.state;
      events.push(...next.events);
    }
    return snap();
  };
  let frame = advance([3, 4, 5]);
  const id = state.gameId;
  const actions: string[] = [];
  await installSpeech(page, false);
  await page.route('**/api/games/' + id + '**', (route) => {
    if (
      route
        .request()
        .url()
        .endsWith('/' + id)
    )
      return route.fulfill({ json: frame });
    if (route.request().url().endsWith('/actions'))
      actions.push(route.request().postDataJSON().action.type);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + id);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await beforeSpeech?.();
  frame = advance(queued ? [6, 7] : [6]);
  // 手账展开时舞台 inert，但仍持续播报。观察同一舞台的序号，不操作被盖住的控件。
  const stage = page.locator('.galgame-stage[aria-label="当前发言"]');
  await expect(stage.locator('.voice-stage__speaker strong')).toHaveText('6号');
  return {
    actions,
    stage,
    queueNext: (seat: 7 | 8 | 9) => {
      frame = advance([seat]);
    },
  };
}

// 平滑滚动还在前往原话，当前语音恰好播完，上一句进入历史。用真实滚动事件对齐，不猜毫秒数。
export async function locateDuringPlayback(
  page: Page,
  finish: boolean,
  from: 'list' | 'stage' = 'list',
) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const list = page.locator('.feed__list');
  if (from === 'list') await list.press('End');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  if (from === 'list' && (page.viewportSize()?.width ?? 1024) >= 1024)
    await page.keyboard.press('Escape');
  else await page.getByRole('button', { name: '菜单（ESC）' }).click();
  await page.getByRole('tab', { name: '公开事件' }).click();
  await list.evaluate((el, change) => {
    const start = el.scrollTop;
    delete el.dataset.reading;
    const advance = () => {
      if (!el.querySelector('.feed__line--highlight') || el.scrollTop >= start) return;
      el.removeEventListener('scroll', advance);
      el.dataset.reading = 'started';
      if (change) Reflect.get(window, '__finishVoice')();
    };
    el.addEventListener('scroll', advance);
  }, finish);
  await page.getByRole('button', { name: /2 号放弃遗言/ }).click();
  await expect(list).toHaveAttribute('data-reading', 'started');
}

export const firstGlyph = (text: Locator) =>
  text.evaluate((el) => {
    const glyph = new Range();
    if (!el.firstChild) return false;
    glyph.setStart(el.firstChild, 0);
    glyph.setEnd(el.firstChild, 1);
    const r = glyph.getBoundingClientRect();
    let top = 0,
      bottom = innerHeight;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === 'visible') continue;
      const y = p.getBoundingClientRect().top + p.clientTop;
      top = Math.max(top, y);
      bottom = Math.min(bottom, y + p.clientHeight);
    }
    return (
      r.height > 0 &&
      r.top >= top - 1 &&
      r.bottom <= bottom + 1 &&
      el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    );
  });

/** 检查公开事件定位后的高亮、读字和焦点。手机 Esc 先收手账，桌面直接开菜单。 */
export async function findEarlierWords({ page }: { page: Page }) {
  const { stage, actions, queueNext } = await openJumpGame(page);
  const list = page.locator('.feed__list');
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  const goal = list.locator('.feed__line--highlight .feed__text');
  const visible = (text = goal) => firstGlyph(text);
  await openJournal(page);
  for (const [width, height, reduce, via] of [
    [360, 720, false, 'esc'],
    [1366, 768, false, 'esc'],
    [568, 320, true, 'click'],
    [720, 360, false, 'enter'],
    [360, 720, true, 'closed'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' });
    await list.press('End');
    await expect(list).toBeFocused();
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    if (via === 'closed') await page.getByRole('button', { name: '收起记录' }).click();
    if (via === 'esc' && width < 1024) {
      await page.keyboard.press('Escape');
      await expect(stage.locator('.galgame-stage__surface')).toBeFocused();
      await menu.press('Enter');
    } else if (via === 'esc') await page.keyboard.press('Escape');
    else if (via === 'enter') await menu.press('Enter');
    else await menu.click();
    await expect(page.getByRole('dialog', { name: '游戏菜单' }), width + 'px ' + via).toBeVisible();
    await page.getByRole('tab', { name: '公开事件' }).click();
    const link = page.getByRole('button', { name: /2 号放弃遗言/ });
    if (via === 'enter') await link.press('Enter');
    else await link.click();
    await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
    await expect(goal).toHaveText('第一句是三号发言。');
    await expect(list.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
    if (reduce) expect(await visible()).toBe(true);
    else
      await expect
        .poll(visible, { message: width + '×' + height + ' 必须能读到目标原话' })
        .toBe(true);
    await expect(list).toBeFocused();
    await expect(stage).toHaveAttribute('data-seq', '38');
    await expect(stage).toContainText('还有 1 条');
    if (via === 'esc' && width >= 1024) {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: '游戏菜单' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(list).toBeFocused();
      expect(await visible()).toBe(true);
    }
    expect(await page.evaluate(() => scrollY)).toBe(0);
  }
  await menu.press('Enter');
  await expect(page.getByRole('dialog', { name: '游戏菜单' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await tabTo(page, list);
  await expect(list).toBeFocused();
  expect(await visible()).toBe(true);
  await locateDuringPlayback(page, true);
  await expect(stage).toHaveAttribute('data-seq', '39');
  await expect(stage).toContainText('还有 0 条');
  await expect(list.locator('[data-seq="38"]')).toHaveCount(1);
  await expect.poll(visible, { message: '换人后原话仍可读' }).toBe(true);
  await expect(list).toBeFocused();
  await expect(list.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
  // 矮横屏换句时，列表自身回到顶端，外层也要留在原话处。
  queueNext(8);
  await expect(stage).toContainText('还有 1 条');
  await page.setViewportSize({ width: 568, height: 320 });
  await locateDuringPlayback(page, true);
  await expect(stage).toHaveAttribute('data-seq', '40');
  await expect(stage).toContainText('还有 0 条');
  await expect(list.locator('[data-seq="39"]')).toHaveCount(1);
  await expect(list).toBeFocused();
  await expect.poll(visible, { message: '横屏换人后原话仍可读' }).toBe(true);
  // 主动收回手账后焦点回舞台，换人后必须仍能看见当前台词。
  queueNext(9);
  await expect(stage).toContainText('还有 1 条');
  const main = page.locator('.app__main');
  const outerPosition = () => main.evaluate((el) => el.scrollTop);
  await closeJournal(page);
  await expect.poll(outerPosition).toBeLessThan(1);
  await expect(stage.locator('.galgame-stage__surface')).toBeFocused();
  await page.evaluate(() => Reflect.get(window, '__finishVoice')());
  await expect(stage).toHaveAttribute('data-seq', '41');
  await expect(stage).toContainText('还有 0 条');
  await expect(list.locator('[data-seq="40"]')).toHaveCount(1);
  expect(await outerPosition(), '换人后保留主动回舞台的位置').toBeLessThan(1);
  await expect(stage.locator('.galgame-stage__surface')).toBeFocused();
  await expect(stage.locator('.voice-stage__speaker strong')).toHaveText('9号');
  await expect
    .poll(() => visible(stage.locator('.voice-stage__text')), {
      message: '收起手账后下一句的首字可读',
    })
    .toBe(true);
  // 主动按 End 回到末尾后，下一次更新不应把人拖回刚才的高亮。
  await openJournal(page);
  await locateDuringPlayback(page, false);
  await list.press('End');
  await page.evaluate(() => Reflect.get(window, '__finishVoice')());
  await expect(stage).toHaveCount(0);
  await expect(list.locator('[data-seq="41"]')).toHaveCount(1);
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(2);
  expect(await visible()).toBe(false);
  expect(actions).toEqual([]);
}

/** 停在一条旧话，队列先播完，下一位稍后才发言。主动滚回舞台后，经过思考提示仍能看到下一位。 */
export async function readAcrossSilence({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const emit = await installStream(page, 9);
  const { stage, actions, queueNext } = await openJumpGame(page, async () => {
    await jump(page, /2 号放弃遗言/);
    await expect(page.locator('.feed__line--highlight')).toHaveAttribute('data-seq', '35');
    await expect
      .poll(() => firstGlyph(page.locator('.feed__line--highlight .feed__text')))
      .toBe(true);
  });
  const main = page.locator('.app__main');
  const list = page.locator('.feed__list');
  const goal = list.locator('[data-seq="35"] .feed__text');
  const speaker = stage.locator('.voice-stage__text');
  const finish = () => page.evaluate(() => Reflect.get(window, '__finishVoice')());
  const position = () => main.evaluate((el) => el.scrollTop);
  await expect(list).toBeFocused();
  await expect.poll(() => firstGlyph(goal), { message: '桌面列表缩短仍可读选择的原话' }).toBe(true);
  await list.press('End');
  await page.setViewportSize({ width: 568, height: 320 });
  await list.press('Home');
  await expect.poll(() => firstGlyph(goal)).toBe(true);
  await finish();
  await expect(stage).toHaveAttribute('data-seq', '39');
  await finish();
  await expect(stage).toHaveCount(0);
  await expect(list.locator('[data-seq="39"]')).toHaveCount(1);
  await page.setViewportSize({ width: 720, height: 360 });
  await expect.poll(() => firstGlyph(goal)).toBe(true);
  const idle = await position();
  queueNext(8);
  await expect(stage).toHaveAttribute('data-seq', '40');
  await expect(list).toBeFocused();
  await expect.poll(() => firstGlyph(goal), { message: '空档后继续读原话' }).toBe(true);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(Math.abs((await position()) - idle)).toBeLessThanOrEqual(1);

  await closeJournal(page);
  await expect.poll(() => firstGlyph(speaker)).toBe(true);
  await expect(stage.locator('.galgame-stage__surface')).toBeFocused();
  await emit('thinking');
  await expect(page.locator('.feed__thinking')).toContainText('9 号正在思考');
  await finish();
  await expect(stage).toHaveCount(0);
  await expect(list.locator('[data-seq="40"]')).toHaveCount(1);
  await expect(page.getByRole('region', { name: '当前思考' })).toBeVisible();
  queueNext(9);
  await expect(stage).toHaveAttribute('data-seq', '41');
  await expect.poll(() => firstGlyph(speaker), { message: '回到舞台后继续听新句' }).toBe(true);
  await expect(page.locator('.app__menu-btn')).toBeFocused();
  expect(actions).toEqual([]);
}
