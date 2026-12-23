import { expect, test } from '@playwright/test';
import { openDecision, tabTo } from './action-keys';
import { reachable } from './readable-history';
import { installSpeech } from './speech-fixture';

test.use({ hasTouch: true });

test('观星室 · 在手账写笔记时从遗言转到开枪，顶栏提示且一次收回就能选择', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await installSpeech(page, false);
  const { show, actions } = await openDecision(page, 'last-words');
  await page.getByRole('textbox', { name: '遗言' }).fill('先听听二号的意见');
  const turn = page.locator('.status__turn dd');
  await expect(turn).toHaveText('1 号遗言');
  const open = page.getByRole('button', { name: '展开记录' });
  await open.tap();
  await page.getByRole('tab', { name: '笔记' }).tap();
  const note = page.getByRole('textbox', { name: '本局笔记' });
  await note.fill('不要漏看这次票型');
  await show('shoot');
  await expect(page.locator('.playfield[inert] .shoot')).toBeAttached();
  await expect(turn).toHaveText('请决定是否开枪');
  await expect(page.locator('.app > .sr-only[role=status]')).toContainText('请决定是否开枪');
  await reachable(turn);
  await reachable(page.getByRole('timer'));
  await expect(note).toBeFocused();
  await page.getByRole('button', { name: '收起记录' }).tap();
  const first = page.getByRole('button', { name: /开枪带走 \d+ 号/ }).first();
  await expect(first).toBeFocused();
  await reachable(first);
  await first.tap();
  await open.tap();
  await expect(note).toHaveValue('不要漏看这次票型');
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  expect(actions).toEqual([]);
});

test('观星室 · 矮横屏查身份时不能用 Tab 盲投弃权，收起后仍能主动弃权', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await installSpeech(page, false);
  const { actions } = await openDecision(page, 'vote');
  const identity = page.locator('.status__id-btn');
  const choice = page.getByRole('button', { name: '投 9 号', exact: true });
  await choice.tap();
  await identity.tap();
  await expect(page.locator('.idcard')).toBeFocused();
  const expand = page.getByRole('button', { name: '展开记录' });
  // 从身份卡按 Tab 到记录。中间不得遇到被挡住的候选人或弃权键。
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    if (await expand.evaluate((el) => document.activeElement === el)) break;
    const focus = page.locator(':focus');
    await expect(focus).not.toHaveCount(0);
    await reachable(focus);
    expect(await focus.evaluate((el) => !!el.closest('.playfield'))).toBe(false);
  }
  await expect(expand).toBeFocused();
  for (const [width, height] of [
    [720, 360],
    [360, 420],
    [568, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(identity).toHaveAttribute('aria-expanded', 'true');
    await reachable(expand);
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('.idcard__mobile-close')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(expand).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.idcard__mobile-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(identity).toBeFocused();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(actions).toEqual([]);
  const skip = page.getByRole('button', { name: '弃权', exact: true });
  // 收起后，剩余高度过小的阶段说明不能产生看不见的 Tab 停靠点。
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    const idle = page.locator('.voice-stage--idle:focus');
    if (await idle.count()) await reachable(idle);
    if (await skip.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(skip).toBeFocused();
  await reachable(skip);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => actions)
    .toEqual([{ type: 'VOTE', target: 'abstain', seat: 1, ts: expect.any(Number) }]);
});

test('观星室 · 桌面展开身份后通过键盘进入手账，页签可见且不丢选票', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await installSpeech(page, false);
  const { actions } = await openDecision(page, 'vote');
  const choice = page.getByRole('button', { name: '投 9 号', exact: true });
  await choice.click();
  const identity = page.locator('.status__id-btn');
  await identity.click();
  await expect(page.locator('.idcard')).toBeFocused();
  const tab = page.getByRole('tab', { name: '发言记录', exact: true });
  await tabTo(page, tab);
  await reachable(tab);
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  // 逆向进手账也要让开身份卡，不依赖先经过左侧行动区。
  await identity.click();
  await tabTo(page, tab, 'Shift+Tab');
  await reachable(tab);
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(actions).toEqual([]);
});

test('观星室 · 身份未收回时从遗言切到开枪，Tab 不会进入背后的发送和不开枪', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await installSpeech(page, false);
  const { show, actions } = await openDecision(page, 'last-words');
  await page.getByRole('textbox', { name: '遗言' }).fill('还在修改这句遗言');
  await page.locator('.status__id-btn').click();
  const close = page.locator('.idcard__mobile-close');
  const record = page.getByRole('button', { name: '展开记录' });
  for (const point of ['last-words', 'shoot']) {
    if (point === 'shoot') {
      await show('shoot');
      await expect(page.locator('.shoot')).toBeAttached();
    }
    await tabTo(page, close);
    await page.keyboard.press('Tab');
    await expect(record).toBeFocused();
    await reachable(record);
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '不开枪', exact: true })).toBeEnabled();
  expect(actions).toEqual([]);
});
