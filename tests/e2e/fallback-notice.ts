import { expect, type Page } from '@playwright/test';
import type { GameEvent } from '../../src/shared/events';
import { encodeSseFrame } from '../../src/shared/stream';
import { checkKeyboardFocus, tabTo } from './action-keys';
import { paint } from './mobile-reading';
import { reachable, readableLine } from './readable-history';

const draft = '我想再听听 3 号。';

// 与服务端一致，先落发言，再记录补位。浏览器只接收 1 号的视图。
async function table(count: 2 | 3) {
  const { sheriffSignupTrace, signupSeats, skipLastWords } = await import('../fixtures/sheriff');
  const { applyEvent } = await import('../../src/engine/apply');
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { project } = await import('../../src/server/project');
  const seed = 13;
  const trace = sheriffSignupTrace({ seed });
  // 警长与警下文字都会占据头像条高度。4 号当选，2 号出局，从 3 号起发言。
  const sign = signupSeats(trace.state, [4]);
  const skip = step(sign.state, { type: 'SPEECH_SKIP', seat: 4, ts: 110 });
  const elected = step(skip.state, { type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
  const day = skipLastWords(elected.state);
  const order = step(day.state, {
    type: 'SHERIFF_ORDER',
    seat: 4,
    startSeat: 3,
    direction: 'clockwise',
    ts: 290,
  });
  let state = order.state;
  const events = [
    ...trace.events,
    ...sign.events,
    ...skip.events,
    ...elected.events,
    ...day.events,
    ...order.events,
  ];
  let stream = '';
  const speak = (text: string, consecutive?: number) => {
    const seat = currentSpeaker(state);
    if (seat === undefined) throw new Error('缺少发言人');
    const ts = 300 + state.seq;
    const next = step(state, { type: 'SPEECH', seat, ts, text });
    state = next.state;
    events.push(...next.events);
    if (seat === 1) return;
    stream += encodeSseFrame({ type: 'done', id: state.seq, seat, text });
    if (!consecutive) return;
    const marker: GameEvent = {
      type: 'DEGRADED',
      gameId: state.gameId,
      ts,
      seq: state.seq + 1,
      visibleTo: 'public',
      payload: { seat, phase: 'DAY_SPEECH', fallbackText: text },
    };
    state = applyEvent(state, marker);
    events.push(marker);
    stream += encodeSseFrame({
      type: 'degraded',
      id: marker.seq,
      seat,
      fallbackText: text,
      consecutive,
    });
  };
  for (let i = 1; i <= 7; i++) {
    if (i <= count) speak('我再看一轮。', i);
    else speak('先听完最后一位的意见，我再看前面几位的说法。');
  }
  expect(currentSpeaker(state)).toBe(1);
  const snapshot = (pending: 'speak' | 'vote') => ({
    view: project({ state, events, observer: 1, pending }),
    seed,
    version: state.seq,
    ai: { mode: 'scripted', model: '' },
    timer: { phase: state.phase, remainingSeconds: 91, totalSeconds: 120 },
  });
  const speech = snapshot('speak');
  speak(draft);
  const summary = step(state, { type: 'SPEECH_SKIP', seat: 4, ts: 500 });
  state = summary.state;
  events.push(...summary.events);
  expect(state.phase).toBe('DAY_VOTE');
  return { id: state.gameId, stream, speech, vote: snapshot('vote') };
}

async function openTable(page: Page, count: 2 | 3) {
  const { id, stream, speech, vote } = await table(count);
  let data = speech;
  const actions: unknown[] = [];
  let retries = 0;
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
  });
  await page.route('**/api/games/' + id + '**', (r) => {
    const req = r.request();
    if (req.url().endsWith('/' + id)) return r.fulfill({ json: data });
    if (req.url().endsWith('/stream')) {
      return r.fulfill({ contentType: 'text/event-stream', body: stream });
    }
    if (req.url().endsWith('/actions')) {
      const action = req.postDataJSON().action;
      actions.push(action);
      if (action.type === 'SPEECH') data = vote;
      return r.fulfill({ json: { version: data.version, events: [] } });
    }
    if (req.url().endsWith('/play')) {
      retries++;
      return r.fulfill({ json: { started: false } });
    }
    return r.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + id);
  await page.getByRole('button', { name: '知道了' }).click();
  const warning = page.getByText('模型不稳定，系统已按规则补位', { exact: true });
  await expect(page.getByText(/连续 3 次.*短句补位/)).toHaveCount(0);
  await expect(warning).toHaveCount(count === 3 ? 1 : 0);
  await expect(page.locator('.feed__degraded')).toHaveCount(count);
  await expect(page.locator('.seat-card__badge--sheriff')).toHaveText(/1.5 票/);
  return { warning, actions, speech, vote, retries: () => retries };
}

async function readLastAndReturn(page: Page) {
  const open = page.getByRole('button', { name: /展开记录/ });
  await tabTo(page, open, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await tabTo(page, page.locator('.feed__list'));
  await page.keyboard.press('End');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await paint(page);
}

async function readAction(page: Page, vote: boolean) {
  const submit = page.getByRole('button', {
    name: vote ? '确认投给 3 号' : '发言',
    exact: true,
  });
  await paint(page);
  await expect(submit).toBeFocused();
  // 确认分成两行时，按钮中心能点到也可能只剩下半行。
  const visible = () =>
    submit.evaluate((el) => {
      const footer = el.closest('footer');
      if (!footer) return false;
      const start = Math.max(0, footer.getBoundingClientRect().top + footer.clientTop);
      const end = Math.min(innerHeight, start + footer.clientHeight);
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = Array.from(range.getClientRects()).filter((r) => r.width && r.height);
      return (
        lines.length > 0 &&
        lines.every(
          (r) =>
            r.top >= start - 1 &&
            r.bottom <= end + 1 &&
            [r.top + 1, r.bottom - 1].every((y) =>
              el.contains(document.elementFromPoint(r.left + r.width / 2, y)),
            ),
        )
      );
    });
  await expect.poll(visible, { message: '能读完整发言按钮或确认目标的每一行' }).toBe(true);
  await reachable(submit);
  await checkKeyboardFocus(submit);
  await reachable(page.getByRole('timer'));
  await reachable(page.locator('.status__id-btn'));
  await reachable(page.locator('.app__menu-btn'));
  await reachable(page.getByRole('button', { name: /展开记录/ }));
  expect(
    await page.evaluate(() => [
      scrollX,
      scrollY,
      document.documentElement.scrollWidth <= innerWidth,
    ]),
  ).toEqual([0, 0, true]);
  if (vote)
    await expect(page.getByRole('button', { name: '投 3 号' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  else await expect(page.locator('#speech')).toHaveValue(draft);
}

export async function playWithFallback({ page }: { page: Page }) {
  await page.setViewportSize({ width: 360, height: 320 });
  const control = await openTable(page, 2);
  await page.locator('#speech').fill(draft);
  await readLastAndReturn(page);
  await tabTo(page, page.getByRole('button', { name: '发言', exact: true }));
  await readAction(page, false);
  await expect(control.warning).toHaveCount(0);
  expect(control.actions).toHaveLength(0);
  const { actions, warning, vote } = await openTable(page, 3);
  for (const ballot of [false, true]) {
    const first = ballot ? page.getByRole('button', { name: '投 3 号' }) : page.locator('#speech');
    const submit = page.getByRole('button', {
      name: ballot ? '确认投给 3 号' : '发言',
      exact: true,
    });
    if (ballot) await first.click();
    else await first.fill(draft);
    for (const [width, height] of [
      [360, 320],
      [360, 361],
      [539, 320],
      [540, 320],
      [568, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      await first.focus();
      await readLastAndReturn(page);
      await tabTo(page, first);
      await paint(page);
      await checkKeyboardFocus(first);
      await reachable(first);
      if (!ballot) {
        const canRead = await first.evaluate((node) => {
          const style = getComputedStyle(node);
          return (
            node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) >=
            parseFloat(style.lineHeight) - 1
          );
        });
        expect(canRead).toBe(true);
      }
      await tabTo(page, submit);
      await readAction(page, ballot);
      await reachable(warning);
    }
    // 不重新按键、点击或聚焦，转屏后原焦点仍应可读。
    await page.setViewportSize({ width: 360, height: 720 });
    await readAction(page, ballot);
    await page.setViewportSize({ width: 375, height: 320 });
    await readAction(page, ballot);
    if (ballot) {
      vote.ai = { mode: 'model', model: 'model-with-a-long-name-for-the-local-projection-2026' };
      await expect(page.locator('.status__mode dd')).toContainText(vote.ai.model);
      await readAction(page, true);
    }
    expect(actions).toHaveLength(ballot ? 1 : 0);
    await page.keyboard.press('Enter');
    await expect.poll(() => actions.length).toBe(ballot ? 2 : 1);
  }
  expect(actions).toEqual([
    expect.objectContaining({ type: 'SPEECH', text: draft, seat: 1 }),
    expect.objectContaining({ type: 'VOTE', target: 3, seat: 1 }),
  ]);
}

export async function waitWithFallback({ page }: { page: Page }) {
  await page.setViewportSize({ width: 360, height: 320 });
  await page.clock.install();
  const { warning, speech, retries, actions } = await openTable(page, 3);
  const box = page.locator('#speech');
  await box.fill(draft);
  speech.timer.remainingSeconds = 0;
  const status = page.getByText(/时间到，正在结算/);
  await expect(status).toBeFocused();
  await reachable(status);
  await expect(box).toHaveValue(draft);
  await page.clock.fastForward(3100);
  const retry = page.getByRole('button', { name: '刷新状态' });
  await expect(retry).toBeVisible();
  await page.keyboard.press('Tab');
  await checkKeyboardFocus(retry);
  await reachable(retry);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/不会重复开/)).toBeVisible();
  await paint(page);
  await reachable(warning);
  await reachable(page.getByRole('timer'));
  await reachable(page.locator('.app__menu-btn'));
  await checkKeyboardFocus(retry);
  await reachable(retry);
  await readLastAndReturn(page);
  await checkKeyboardFocus(retry);
  await reachable(warning);
  await reachable(retry);
  expect(
    await page.evaluate(() => [scrollY, document.documentElement.scrollHeight <= innerHeight]),
  ).toEqual([0, true]);
  expect(retries()).toBe(1);
  expect(actions).toHaveLength(0);
}
