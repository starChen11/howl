import { expect, type Page } from '@playwright/test';
import type { GameEvent } from '../../src/shared/events';
import { encodeSseFrame } from '../../src/shared/stream';
import { dismissResultModal } from './helpers';
import { openJournal, readableLine, reachable } from './readable-history';

const text = '我先过。';

// 警长最后发言，又单独归票。先收到流里的补位消息，刷新后只读同局投影。
async function sheriffVote() {
  const { sheriffSignupTrace, signupSeats, skipLastWords } = await import('../fixtures/sheriff');
  const { applyEvent } = await import('../../src/engine/apply');
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { project } = await import('../../src/server/project');
  const seed = 13;
  // 5 号出局，从 6 号顺时针发言，4 号最后说完再归票。
  const trace = sheriffSignupTrace({ seed, killTarget: 5 });
  const sign = signupSeats(trace.state, [4]);
  let state = sign.state;
  const events = [...trace.events, ...sign.events];
  const act = (action: Parameters<typeof step>[1]) => {
    const result = step(state, action);
    expect(result.events.some((e) => e.type === 'REJECTED')).toBe(false);
    state = result.state;
    events.push(...result.events);
  };
  const words = { type: 'SPEECH', seat: 4, text } as const;
  act({ ...words, ts: 110 });
  act({ type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
  const day = skipLastWords(state);
  state = day.state;
  events.push(...day.events);
  act({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: 190 });
  for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i++) {
    const seat = currentSpeaker(state);
    if (seat === undefined) throw new Error('发言顺序缺失');
    act({
      type: 'SPEECH',
      seat,
      ts: 200 + i,
      text: seat === 4 ? text : '我想先听完这轮发言，再对照前面几位的说法。',
    });
  }
  expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
  act({ ...words, ts: 300 });
  expect(state.phase).toBe('DAY_VOTE');
  const gameId = state.gameId;
  const snapshot = (pending: 'vote' | null) => ({
    view: project({ state, events, observer: 1, pending }),
    version: state.seq,
    seed,
    ai: { mode: 'scripted' },
  });
  const live = snapshot('vote');
  const ids = live.view.publicEvents
    .filter(
      (e) =>
        (e.type === 'SPEECH' || e.type === 'SHERIFF_SPEECH') &&
        (e.payload as { seat: number }).seat === 4,
    )
    .map((e) => e.seq);
  const final = ids[2];
  if (ids.length !== 3 || final === undefined) throw new Error('缺少竞选、发言或归票');
  const marker: GameEvent = {
    type: 'DEGRADED',
    gameId,
    seq: state.seq + 1,
    ts: 301,
    visibleTo: 'public',
    payload: { seat: 4, phase: 'DAY_SHERIFF_FINAL_SPEECH', fallbackText: text },
  };
  state = applyEvent(state, marker);
  events.push(marker);
  for (const { seat, alive } of state.seats) {
    if (alive) act({ type: 'VOTE', seat, target: seat === 3 ? 'abstain' : 3, ts: 400 + seat });
  }
  const result = snapshot(null);
  expect(result.view.publicEvents.some((e) => e.type === 'VOTE_REVEALED')).toBe(true);
  const stream =
    encodeSseFrame({ type: 'done', seat: 4, id: final, text }) +
    encodeSseFrame({ type: 'degraded', seat: 4, id: marker.seq, fallbackText: text });
  return { gameId, ids, final, live, result, stream };
}

export async function findSheriffVote({ page }: { page: Page }) {
  const { gameId, ids, final, live, result, stream } = await sheriffVote();
  await page.setViewportSize({ width: 360, height: 720 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
  });
  let snapshotOnly = false;
  await page.route('**/api/games/' + gameId + '**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/' + gameId)) return route.fulfill({ json: snapshotOnly ? result : live });
    if (!snapshotOnly && url.endsWith('/stream'))
      return route.fulfill({ contentType: 'text/event-stream', body: stream });
    return route.fulfill({ status: 204 });
  });
  const rows = page.locator('.feed__line').filter({ hasText: text });
  for (const refresh of [false, true]) {
    snapshotOnly = refresh;
    if (refresh) await page.reload();
    else await page.goto('/?game=' + gameId);
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
    await openJournal(page);
    await expect(rows).toHaveCount(3);
    await expect(rows.locator('.feed__text')).toHaveText([text, text, text]);
    expect(
      await rows.evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-seq')))),
    ).toEqual(ids);
    await expect(rows.first().locator('.feed__tag')).toHaveText('竞选发言');
    await expect(rows.last().locator('.feed__degraded')).toHaveText('（模型降级）');
    await expect(page.locator('.feed__degraded')).toHaveCount(1);
  }
  const history = page.locator('.feed__list');
  await history.focus();
  // 直接回看仍能找到最后一条代发，唱票则要找之前同席同文的本人原话。
  await page.keyboard.press('End');
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
  const fallback = rows.last();
  await expect(fallback).toHaveAttribute('data-seq', String(final));
  await expect(async () => {
    await reachable(fallback.locator('.feed__text'));
    await reachable(fallback.locator('.feed__degraded'));
  }).toPass({ timeout: 5000 });
  await page.keyboard.press('Home');
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  await expect.poll(() => readableLine(page, 'last')).toBe(false);
  const menu = page.getByRole('button', { name: '菜单（ESC）' });
  await reachable(menu);
  await menu.click();
  await page.getByRole('tab', { name: '公开事件' }).click();
  await page.getByRole('button', { name: /1 号投 3 号/ }).click();
  await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
  const target = page.locator('.feed__line--highlight');
  await expect(target).toHaveAttribute('data-seq', String(ids[1]));
  await expect(target.locator('.feed__text')).toHaveText(text);
  await expect(target.locator('.feed__degraded')).toHaveCount(0);
  await expect(fallback.locator('.feed__degraded')).toHaveText('（模型降级）');
  await expect(async () => {
    await reachable(target.locator('.feed__text'));
    await reachable(target);
  }).toPass({ timeout: 5000 });
}
