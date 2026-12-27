import { expect, test, type Page } from '@playwright/test';

import { assignCharacters, characterForSeat } from '../../src/client/characters/roster';
import { dismissResultModal } from './helpers';
import { closeJournal, openJournal, reachable } from './readable-history';
import { installSpeech } from './speech-fixture';
import { buildOriginFixture, FORGED_WORDS, SAME_WORDS, silentWav } from './voice-origin';

test.describe.configure({ mode: 'parallel' });

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 360, height: 720 },
] as const;

type OriginFixture = Awaited<ReturnType<typeof buildOriginFixture>>;
type SkipItem = { seq: number; seat: number };

function daySkipsOf(fixture: OriginFixture): SkipItem[] {
  const skips = fixture.voteFrame.view.publicEvents
    .filter((e) => e.type === 'SPEECH_SKIPPED')
    .map((e) => ({ seq: e.seq, seat: (e.payload as { seat: number }).seat }));
  expect(skips.map((item) => item.seat)).toEqual([9, 3]);
  return skips;
}

async function routeOrigin(page: Page, gameId: string, getFrame: () => unknown) {
  const synthesized: number[] = [];
  const turnReports: string[] = [];
  await page.route(`**/api/games/${gameId}**`, (route) => {
    const req = route.request();
    const url = req.url();
    if (url.endsWith(`/${gameId}`)) return route.fulfill({ json: getFrame() });
    if (url.endsWith('/voice/synthesize')) {
      const { seq } = req.postDataJSON() as { seq: number };
      synthesized.push(seq);
      return route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav(seq) });
    }
    if (url.endsWith('/turn')) {
      turnReports.push((req.postDataJSON() as { status: string }).status);
    }
    return route.fulfill({ status: 204 });
  });
  return { synthesized, turnReports };
}

async function assertSkipHistory(page: Page, fixture: OriginFixture, skips: SkipItem[]) {
  const characters = assignCharacters(fixture.voteFrame.seed);
  await openJournal(page);
  const list = page.locator('.feed__list');
  const fallback = page.locator('.status__fallback');
  for (const { seq, seat } of skips) {
    const row = list.locator(`[data-seq="${seq}"]`);
    await expect(row).toHaveCount(1);
    await row.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await reachable(row);
    await expect(row).toContainText(new RegExp(`${seat}\\s*号`));
    await expect(row).toContainText('过麦');
    await expect(row).not.toContainText(/系统代发|来源存疑|模型降级|降级|补位|故障/);
    await expect(row).not.toContainText(SAME_WORDS);
    await expect(row).not.toContainText(characterForSeat(characters, seat).name);
    await expect(row.locator('.feed__degraded')).toHaveCount(0);
    if ((await fallback.count()) > 0) {
      await expect(fallback).not.toContainText(new RegExp(`${seat}\\s*号|过麦`));
    }
  }
  const rowOf = (key: string) => list.locator(`[data-seq="${fixture.recorded[key]}"]`);
  await expect(rowOf('daySystem')).toContainText('系统代发');
  await expect(rowOf('daySystem').locator('.feed__degraded')).toHaveText('（模型降级）');
  await expect(rowOf('realSame')).toContainText(SAME_WORDS);
  await expect(rowOf('realSame')).toContainText(characterForSeat(characters, 7).name);
  await expect(rowOf('realSame')).not.toContainText(/系统代发|来源存疑|过麦/);
  await expect(rowOf('legacyUncertain')).toContainText('来源存疑');
  await expect(rowOf('forgedLabel')).toContainText(FORGED_WORDS);
  await expect(rowOf('forgedLabel')).not.toContainText('· 系统代发');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await closeJournal(page);
}

test('RFC-035 AC-7 · 双端首屏与刷新保留唯一可读的普通过麦中性记录', async ({ page }) => {
  const fixture = await buildOriginFixture();
  const skips = daySkipsOf(fixture);
  await installSpeech(page, false);
  const { synthesized } = await routeOrigin(page, fixture.gameId, () => fixture.voteFrame);
  for (const viewport of VIEWPORTS) {
    await page.goto('about:blank');
    await page.setViewportSize(viewport);
    for (const reload of [false, true]) {
      await (reload ? page.reload() : page.goto(`/?game=${fixture.gameId}`));
      await expect(page.locator('.app')).toBeVisible();
      await dismissResultModal(page);
      await expect(page.getByRole('region', { name: '当前发言' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '弃权', exact: true })).toBeEnabled();
      expect(synthesized).toEqual([]);
      await assertSkipHistory(page, fixture, skips);
    }
  }
});

test('RFC-035 AC-1/3/7 · 动态推进普通过麦不播报不合成，归档只留中性记录', async ({ page }) => {
  const fixture = await buildOriginFixture();
  const { gameId, initial, voteFrame, speakerSeqs } = fixture;
  const skips = daySkipsOf(fixture);
  const allSkipped = voteFrame.view.publicEvents
    .filter((e) => e.type.endsWith('_SKIPPED'))
    .map((e) => e.seq);
  await installSpeech(page, false);
  let frame = initial;
  const { synthesized, turnReports } = await routeOrigin(page, gameId, () => frame);
  await page.setViewportSize(VIEWPORTS[0]);
  await page.goto(`/?game=${gameId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  frame = voteFrame;
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible();
  await expect(stage).toContainText(`还有 ${speakerSeqs.length - 1} 条`);
  await expect(stage).not.toContainText('过麦');
  await expect.poll(() => synthesized.length).toBe(speakerSeqs.length);
  await stage.getByRole('button', { name: '快进本轮' }).click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByRole('button', { name: '弃权', exact: true })).toBeEnabled();
  expect(turnReports.at(-1)).toBe('ready');
  for (const seq of allSkipped) expect(synthesized).not.toContain(seq);
  expect(synthesized.every((seq) => speakerSeqs.includes(seq))).toBe(true);
  await assertSkipHistory(page, fixture, skips);
});
