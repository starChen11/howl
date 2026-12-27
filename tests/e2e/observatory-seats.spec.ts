import { expect, test, type Locator, type Page } from '@playwright/test';

import type { GameViewResponse } from '../../src/client/api';
import type { EventEnvelope } from '../../src/shared/events';
import { dismissResultModal } from './helpers';
import { paint } from './mobile-reading';
import {
  assertNoSystemStage,
  buildSeatsSourceFixture,
  button,
  historyList,
  mountMockGame,
} from './observatory-source';
import { closeJournal, openJournal, reachable } from './readable-history';
import { installSpeech } from './speech-fixture';

test.describe.configure({ mode: 'parallel' });
test.use({ hasTouch: true });

const gameId = 'observatory-seats';
const speakers = [4, 5, 6, 7, 8, 9];

function atTable(played: boolean): GameViewResponse {
  const publicEvents: EventEnvelope[] = [
    {
      gameId,
      seq: 1,
      ts: 1,
      type: 'DAY_STARTED',
      visibleTo: 'public',
      payload: { day: 1, diedLastNight: [], speechStartSeat: 4 },
    },
  ];
  if (played) {
    for (const seat of speakers) {
      publicEvents.push({
        gameId,
        seq: seat - 2,
        ts: seat,
        type: 'SPEECH',
        visibleTo: 'public',
        payload: { seat, text: seat + ' 号刚才说到的票型值得留意。' },
      });
    }
  }
  return {
    version: publicEvents.length,
    seed: 13,
    ai: { mode: 'scripted', model: null },
    timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 89 },
    view: {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      pending: played ? 'speak' : null,
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [],
      sheriffSeat: 4,
      badge: 'held',
      publicEvents,
      privateEvents: [],
      legalTargets: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
    },
  };
}

// 检查整席在原生横向滚动容器内，不能靠 Playwright 替玩家滚入视口。
const fullSeats = (list: Locator) =>
  list.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll<HTMLElement>('[data-seat]'))
      .filter((seat) => {
        const r = seat.getBoundingClientRect();
        return r.left >= bounds.left - 1 && r.right <= bounds.right + 1;
      })
      .map((seat) => Number(seat.dataset.seat));
  });

async function swipeToStart(page: Page, list: Locator) {
  const rect = await list.boundingBox();
  if (!rect) throw new Error('席位条不可见');
  const session = await page.context().newCDPSession(page);
  const point = (x: number) => [{ x: rect.x + x, y: rect.y + rect.height / 2 }];
  try {
    // 浏览器原生触摸平移，保留移动阈值和惯性，不在用例里直接赋值 scrollLeft。
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(18) });
    for (let x = 38; x < rect.width - 8; x += 20) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x) });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await session.detach();
  }
}

for (const [width, interaction] of [
  [360, '键盘'],
  [390, '触屏'],
] as const) {
  test('观星室 · ' + interaction + '翻看九席时暂离当前，再恢复跟随', async ({ page }) => {
    let frame = atTable(false);
    await page.setViewportSize({ width, height: 720 });
    await installSpeech(page, false);
    await page.route('**/api/games/' + gameId + '**', (route) =>
      route
        .request()
        .url()
        .endsWith('/' + gameId)
        ? route.fulfill({ json: frame })
        : route.fulfill({ status: 204 }),
    );
    await page.goto('/?game=' + gameId);
    const list = page.locator('.seat-roster__list');
    await expect(list).toBeVisible();
    await dismissResultModal(page);
    const current = page.locator('.seat-card--speaking');
    const resume = page.getByRole('button', { name: '回到当前' });
    const next = page.getByRole('button', { name: '下一条', exact: true });
    await expect(current).toHaveAttribute('data-seat', '4');
    expect(await fullSeats(list)).toEqual(expect.arrayContaining([1, 2, 3, 4]));
    expect(await list.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(72);
    await expect(resume).toHaveCount(0);

    frame = atTable(true);
    await expect(current).toHaveAttribute('data-cue', 'playing');
    for (const seat of [5, 6]) {
      await next.click();
      await expect(current).toHaveAttribute('data-seat', String(seat));
      await expect.poll(() => fullSeats(list)).toContain(seat);
    }
    await expect.poll(() => fullSeats(list)).toContain(9);
    if (interaction === '键盘') {
      await list.press('Home');
    } else {
      await swipeToStart(page, list);
    }
    await reachable(resume);
    await expect.poll(() => fullSeats(list)).toContain(1);
    for (const seat of [7, 8]) {
      await next.click();
      await expect(current).toHaveAttribute('data-seat', String(seat));
      await paint(page);
      const seats = await fullSeats(list);
      expect(seats).toContain(1);
      expect(seats.length).toBeGreaterThanOrEqual(4);
      expect(seats).not.toContain(seat);
    }

    if (interaction === '键盘') {
      await resume.press('Enter');
      await expect(list).toBeFocused();
    } else {
      await resume.tap();
    }
    await expect(resume).toHaveCount(0);
    await expect.poll(() => fullSeats(list)).toContain(8);
    await next.click();
    await expect(current).toHaveAttribute('data-seat', '9');
    await expect.poll(() => fullSeats(list)).toContain(9);
    await next.click();
    await expect(current).toHaveAttribute('data-seat', '1');
    await expect.poll(() => fullSeats(list)).toContain(1);
    await expect(page.getByRole('textbox', { name: '你的发言' })).toHaveValue('');
    await list.press('End');
    await reachable(resume);
    await expect.poll(() => fullSeats(list)).toContain(9);
    if (interaction === '键盘') {
      // 无发言人的表决阶段不能推测席位。手动停在末席后，静音、切换轮次都保留位置。
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: '设置' }).click();
      await page.getByRole('checkbox', { name: '语音播报', exact: true }).click();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: '开启语音' })).toBeVisible();
      const position = await list.evaluate((el) => el.scrollLeft);
      frame = {
        ...frame,
        version: frame.version + 1,
        timer: { phase: 'DAY_VOTE', totalSeconds: 120, remainingSeconds: 87 },
        view: {
          ...frame.view,
          phase: 'DAY_VOTE',
          pending: 'vote',
          legalTargets: [2, 3, 4, 5, 6, 7, 8, 9],
        },
      };
      await expect(page.locator('.status__turn dd')).toHaveText('请投票');
      await expect(current).toHaveCount(0);
      await paint(page);
      expect(await list.evaluate((el) => el.scrollLeft)).toBe(position);
      await page.setViewportSize({ width: 1023, height: 768 });
      await expect.poll(() => fullSeats(list)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      await reachable(page.getByRole('button', { name: '展开记录' }));
      expect(
        await page.evaluate(() => [
          scrollX,
          scrollY,
          document.documentElement.scrollWidth <= innerWidth,
        ]),
      ).toEqual([0, 0, true]);
    }
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(resume).toHaveCount(0);
    expect(await fullSeats(list)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
}

for (const [label, width] of [
  ['手机 360', 360],
  ['桌面 1366', 1366],
] as const) {
  test(`CR-032 · ${label} · 代发不上舞台、无表情与席位高亮`, async ({ page }) => {
    const height = width < 1024 ? 720 : 768;
    await page.setViewportSize({ width, height });
    const fixture = await buildSeatsSourceFixture();
    const { seqs } = fixture;
    const table = await mountMockGame(page, fixture.gameId, fixture.initial);
    const list = page.locator('.seat-roster__list');
    const current = page.locator('.seat-card--speaking');
    const stage = page.getByRole('region', { name: '当前发言' });

    table.setFrame(fixture.mixedBatch);
    await expect(stage).toBeVisible();
    await expect(stage.locator('.voice-stage__speaker')).toContainText('6号');
    await expect(stage.locator('.char-portrait')).toHaveAttribute('data-expression', 'neutral');
    await expect(stage).toContainText('还有 1 条');
    await expect(current).toHaveAttribute('data-seat', '6');
    await expect(current).toHaveAttribute('data-cue', 'playing');
    if (width < 1024) {
      expect(await list.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(72);
      await expect.poll(() => fullSeats(list)).toContain(6);
    }

    await button(page, '下一条').click();
    await expect(stage.locator('.voice-stage__speaker')).toContainText('9号');
    await expect(stage).toContainText('还有 0 条');
    await expect(current).toHaveAttribute('data-seat', '9');
    if (width < 1024) await expect.poll(() => fullSeats(list)).toContain(9);

    await button(page, '下一条').click();
    await expect(stage).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '你的发言' })).toBeVisible();

    let savedScrollLeft = 0;
    if (width < 1024) {
      await list.focus();
      await list.press('End');
      await expect.poll(() => fullSeats(list)).toContain(9);
      savedScrollLeft = await list.evaluate((el) => el.scrollLeft);
    }

    table.setFrame(fixture.voteAfterSystem);
    await expect(page.locator(`.feed__line[data-seq="${seqs.finalSystem}"]`)).toBeAttached();
    await expect(button(page, '弃权')).toBeEnabled();
    await assertNoSystemStage(page);
    if (width < 1024) {
      await paint(page);
      expect(await list.evaluate((el) => el.scrollLeft)).toBe(savedScrollLeft);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }

    await openJournal(page);
    const feed = historyList(page);
    const row = (seq: number) => feed.locator(`[data-seq="${seq}"]`);
    await expect(row(seqs.seat7System)).toContainText('系统代发');
    await expect(row(seqs.seat8Uncertain)).toContainText('来源存疑');
    await expect(row(seqs.finalSystem)).toContainText('系统代发');
    await closeJournal(page);
    table.verifyClean();
  });
}
