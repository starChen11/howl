import { test, expect } from '@playwright/test';
import { step } from '../../src/engine/step';
import { project } from '../../src/server/project';
import { nightTrace, roleSeat } from '../fixtures/night';
import { dismissResultModal } from './helpers';
import { checkText } from './text-contrast';
import { reachable } from './readable-history';

test.describe.configure({ mode: 'parallel' });
for (const size of [
  { width: 360, height: 720 },
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
]) {
  test('观星室 · 首夜查验 · ' + size.width, async ({ page }, info) => {
    const { state, events } = nightTrace(13);
    const next = step(state, {
      type: 'WOLF_KILL',
      seat: roleSeat(state, 'wolf'),
      target: 2,
      ts: 80,
    });
    expect(roleSeat(next.state, 'seer')).toBe(3);
    const view = project({
      state: next.state,
      events: [...events, ...next.events],
      observer: 3,
      pending: 'check',
    });
    const gameId = state.gameId;
    const frame = {
      seed: 13,
      view,
      version: next.state.seq,
      ai: { mode: 'scripted' },
      timer: { phase: next.state.phase, totalSeconds: 120, remainingSeconds: 86 },
    };
    const written: unknown[] = [];
    await page.setViewportSize(size);
    await page.route('**/api/games/' + gameId + '**', (route) => {
      const request = route.request();
      if (request.url().endsWith('/' + gameId)) return route.fulfill({ json: frame });
      if (request.url().endsWith('/actions')) {
        written.push(request.postDataJSON());
        return route.fulfill({ json: { events: [], version: frame.version + 1 } });
      }
      return route.fulfill({ status: 204 });
    });
    await page.goto('/?game=' + gameId);
    const choices = page.locator('.night .target-card');
    await expect(choices).toHaveCount(8);
    await dismissResultModal(page);
    await expect(page.locator('.app')).toHaveAttribute('data-theme', 'night');
    await expect(page.locator('.status__turn dd')).toHaveText('请查验');
    const positions = new Set<number>();
    for (const choice of await choices.all()) {
      await reachable(choice);
      const rect = await choice.boundingBox();
      if (!rect) throw Error('候选不可见');
      expect(Math.min(rect.height, rect.width)).toBeGreaterThanOrEqual(44);
      positions.add(Math.round(rect.y));
    }
    expect(positions.size).toBe(2);
    const seat = page.getByRole('button', { name: '验 / 查验 8 号', exact: true });
    await seat.click();
    await expect(seat).toHaveAttribute('aria-pressed', 'true');
    const confirm = page.getByRole('button', { name: '确认查验 8 号', exact: true });
    await reachable(confirm);
    for (const selector of [
      '.night__hint',
      '.night--check h2',
      '.night .target-picker__confirm',
      '.status__timer',
      '.night .target-card__seat',
    ])
      await checkText(page, selector);
    await page.screenshot({
      path: info.outputPath('首夜-' + size.width + '-查验.png'),
      animations: 'disabled',
    });
    expect(written).toEqual([]);
    await confirm.click();
    await expect.poll(() => written.length).toBe(1);
    expect(written[0]).toMatchObject({
      expectedVersion: frame.version,
      action: { type: 'SEER_CHECK', seat: 3, target: 8 },
    });
  });
}
