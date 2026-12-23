import { expect, type Page } from '@playwright/test';
import { checkCardText, tabTo } from './action-keys';
import { dismissResultModal } from './helpers';
import { installSpeech } from './speech-fixture';
import { installStream, paint } from './mobile-reading';
import { openJumpGame } from './record-jumps';
import { openJournal, closeJournal, reachable } from './readable-history';
import { readWords, visibleLetter } from './reading-keys';

/** 白天八人发言后，旧连接已超出补偿窗口。轮询仍能让狼队听到第二夜己方的第一句。 */
async function nightWithSync(page: Page) {
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { sheriffSignupTrace, skipSheriffElection } = await import('../fixtures/sheriff');
  const { project } = await import('../../src/server/project');
  const { StreamBus } = await import('../../src/server/stream/bus');
  const { SseOutputChannel } = await import('../../src/server/channels/sse');
  const seed = 13;
  const signup = sheriffSignupTrace({ seed });
  const day = skipSheriffElection(signup.state);
  const events = [...signup.events, ...day.events];
  let state = day.state;
  const { gameId } = state;
  const bus = new StreamBus();
  const output = new SseOutputChannel(bus, gameId);
  const play = (action: Parameters<typeof step>[1]) => {
    const next = step(state, action);
    expect(next.events.some((e) => e.type === 'REJECTED')).toBe(false);
    state = next.state;
    events.push(...next.events);
  };
  for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i++) {
    const seat = currentSpeaker(state);
    if (!seat) throw new Error('未找到发言人');
    const text = '我打算先听听大家的看法。'.repeat(4);
    const id = state.seq + 1;
    if (seat !== 1) {
      output.thinking(seat, id);
      for (const letter of text) output.emit({ id, seat, text: letter, final: false });
      output.emit({ id, seat, text, final: true });
    }
    play({ type: 'SPEECH', seat, text, ts: 300 + i });
  }
  expect(state.phase).toBe('DAY_VOTE');
  for (const { seat, alive } of state.seats)
    if (alive) play({ type: 'VOTE', ts: 340 + seat, seat, target: 'abstain' });
  expect(state.phase).toBe('NIGHT_WOLF_CHAT');
  expect(bus.replay(gameId, 0)).toBeUndefined();
  const snap = () => ({
    gameId,
    seed,
    version: state.seq,
    view: project({ state, events, observer: 1, pending: 'chat' }),
    ai: { mode: 'scripted' },
    timer: { phase: state.phase, totalSeconds: 30, remainingSeconds: 18 },
  });
  let view = snap();
  const actions: unknown[] = [];
  let reveal!: () => void;
  const pending = new Promise<void>((resolve) => {
    reveal = resolve;
  });
  await page.route('**/api/games/' + gameId + '**', async (route) => {
    const req = route.request();
    if (req.url().endsWith('/' + gameId)) return route.fulfill({ json: view });
    if (req.url().endsWith('/stream')) {
      await pending;
      return route.fulfill({
        contentType: 'text/event-stream',
        body: 'id: 0\ndata: {"type":"error","id":0,"message":"SNAPSHOT_REQUIRED"}\n\n',
      });
    }
    if (req.url().endsWith('/actions')) actions.push(req.postDataJSON().action);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + gameId, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  return {
    actions,
    reveal,
    speak(text: string) {
      play({ type: 'WOLF_CHAT', ts: 370, seat: 7, text });
      view = snap();
    },
  };
}

export async function readDuringSync({ page }: { page: Page }) {
  await page.setViewportSize({ width: 540, height: 320 });
  await installSpeech(page, false);
  const { actions, reveal, speak } = await nightWithSync(page);
  const stage = page.getByRole('region', { name: '当前发言' });
  const toggle = page.locator('.feed__toggle');
  const controls = stage.getByRole('toolbar').getByRole('button');
  const surface = stage.locator('.galgame-stage__surface');
  const words = stage.locator('.voice-stage__text');
  try {
    speak('这晚先看看大家的意见');
    await expect(words).toContainText('这晚先看看大家的意见');
    await page.getByRole('button', { name: /我的身份/ }).tap();
    await tabTo(page, toggle);
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAccessibleName(/^展开记录/);
    await tabTo(page, toggle);
    await expect(controls).toHaveCount(4);
    await tabTo(page, controls.last(), 'Shift+Tab');
    await reachable(controls.last());
  } finally {
    reveal();
  }

  const live = page.locator('.feed__thinking--error');
  await expect(live).toContainText('正在自动同步最新发言');
  await paint(page);
  await expect(controls.last()).toBeFocused();
  await reachable(controls.last());
  for (const [width, height] of [
    [500, 320],
    [540, 320],
    [568, 320],
    [360, 420],
    [360, 467],
    [360, 480],
    [812, 375],
  ] as const) {
    await page.setViewportSize({ width, height });
    await paint(page);
    await reachable(live);
    await checkCardText(live);
    await reachable(toggle);
    await page.getByRole('button', { name: /我的身份/ }).tap();
    await checkCardText(page.locator('.idcard--mobile-open .idcard__role'));
    await reachable(live);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /我的身份/ })).toBeFocused();
    await tabTo(page, toggle);
    for (const button of (await controls.all()).reverse()) {
      await tabTo(page, button, 'Shift+Tab');
      await reachable(button);
    }
    await tabTo(page, surface, 'Shift+Tab');
    // 短句不需要滚动，外层舞台仍有滚动条。翻页的原生惯性可能在 Home / End 后才盖住字。
    if (width === 500 || height === 480) {
      await expect(surface).toBeFocused();
      for (const move of ['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown']) {
        const up = move.endsWith('Up');
        await page.keyboard.press(up ? 'End' : 'Home');
        await paint(page);
        // 保留真实按键事件。即使本机这一帧还没开始惯性滚动，也不能再由浏览器接管。
        const stroke = await page.evaluateHandle(() => {
          let handled = false;
          window.addEventListener(
            'keydown',
            (event) => {
              handled = event.defaultPrevented;
            },
            { once: true },
          );
          return () => handled;
        });
        await page.keyboard.press(move);
        await paint(page);
        await page.keyboard.press(up ? 'Home' : 'End');
        const handled = await stroke.evaluate((check) => check());
        await stroke.dispose();
        const top = await stage.evaluate((el) => el.scrollTop);
        await paint(page);
        await paint(page);
        await expect(surface).toBeFocused();
        expect(await visibleLetter(words, !up), move + ' 后台词仍能完整阅读').toBe(true);
        expect(await stage.evaluate((el) => el.scrollTop), move + ' 后位置已稳定').toBe(top);
        expect(handled, move + ' 不应触发第二次原生滚动').toBe(true);
      }
    }
    for (const key of ['Home', 'End', 'Home']) {
      await page.keyboard.press(key);
      await expect
        .poll(() => visibleLetter(words, key === 'End'), {
          message: width + 'px 下同步时仍能读到台词 ' + key,
        })
        .toBe(true);
    }
    await reachable(page.locator('.app__menu-btn'));
    await reachable(toggle);
  }
  expect(actions).toEqual([]);
}

/** 第 38 条长句。正文和舞台都有滚动条，Home 必须把第一行完整带回可见区。 */
export async function readFoldedSpeech({ page }: { page: Page }) {
  await page.setViewportSize({ width: 512, height: 320 });
  const emit = await installStream(page, 8);
  const { stage, actions } = await openJumpGame(page, undefined, false);
  await expect(stage).toHaveAttribute('data-seq', '38');
  const toggle = page.locator('.feed__toggle');
  await openJournal(page);
  await closeJournal(page);
  const controls = stage.getByRole('toolbar').getByRole('button');
  const words = stage.locator('.voice-stage__text');
  const surface = stage.locator('.galgame-stage__surface');
  for (const live of ['thinking', 'error'] as const) {
    if (live === 'error') await page.setViewportSize({ width: 540, height: 320 });
    await page.getByRole('button', { name: /我的身份/ }).tap();
    await emit(live);
    const notice = page.locator('.feed__thinking');
    await expect(notice).toContainText(live === 'thinking' ? '8 号正在思考' : '正在自动同步');
    await reachable(notice);
    await checkCardText(notice);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /我的身份/ })).toBeFocused();
    await tabTo(page, toggle);
    for (const button of (await controls.all()).reverse()) {
      await tabTo(page, button, 'Shift+Tab');
      await reachable(button);
    }
    await tabTo(page, surface, 'Shift+Tab');
    await readWords(page, words, surface);
    await reachable(toggle);
    await reachable(notice);
    await reachable(page.locator('.app__menu-btn'));
  }
  expect(actions).toEqual([]);
}
