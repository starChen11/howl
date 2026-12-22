import { expect, test, type Page } from '@playwright/test';
import { verifyTicketAtReplay } from './ticket-at-replay';
import { watchClicks } from './action-keys';
import { nextFrame, passSheriffElection, waitForMyTurn } from './helpers';
import { openWithShortNarration } from './short-narration';

/** 首夜死讯公布前先过警长竞选。早到的提示可以关闭，天亮卡要留给键盘确认。 */
export async function waitForDawn(page: Page) {
  const dawn = page.getByRole('alertdialog', { name: '天亮了' });
  const earlier = page
    .getByRole('alertdialog')
    .filter({ hasNot: page.getByRole('heading', { name: '天亮了' }) });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await dawn.isVisible()) break;
    if (await earlier.isVisible()) {
      await earlier
        .getByRole('button', { name: '知道了' })
        .click({ timeout: 800 })
        .catch(() => undefined);
      continue;
    }
    if (await passSheriffElection(page)) continue;
    await nextFrame(page);
  }
  await expect(dawn).toBeVisible();
  return dawn;
}

export async function voteByKeyboard({ page }: { page: Page }) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openWithShortNarration(page, '/?seed=13');
  await expect(page.locator('.app')).toBeVisible();

  // 先发言，推进到投票阶段
  await waitForMyTurn(page);
  const box = page.getByLabel('你的发言');
  await box.fill('我来说一句。');
  await box.press('Enter');

  // 投票按钮出现后，**真的按 Tab** 走过去并按 Enter 选中，再 Tab 到确认按钮提交（RFC-033 AC-9 两步确认）
  const voteButton = page.getByRole('button', { name: /^投 \d+ 号$/ }).first();
  await expect(voteButton).toBeVisible({ timeout: 25_000 });

  let reached = false;
  for (let hop = 0; hop < 45 && !reached; hop += 1) {
    await page.keyboard.press('Tab');
    reached = await voteButton.evaluate((element) => element === document.activeElement);
  }
  expect(reached, 'Tab 到不了投票按钮').toBe(true);

  // 第一次按 Enter 仅选中候选头像，不提交 POST /actions
  let submittedEarly = false;
  const onReq = (req: { url: () => string; method: () => string }) => {
    if (req.url().includes('/actions') && req.method() === 'POST') submittedEarly = true;
  };
  page.on('request', onReq);
  await page.keyboard.down('Enter');
  await expect(voteButton).toHaveAttribute('aria-pressed', 'true');
  // 观察窗口与移焦、重复按键重叠，不阻塞这些操作。
  const observeUntil = Date.now() + 200;
  expect(submittedEarly, '单点投票候选不应直接提交动作').toBe(false);

  // 继续 Tab 走到确认按钮并按 Enter 提交
  const confirmButton = page.getByRole('button', { name: /^确认投给 \d+ 号$/ });
  await expect(confirmButton).toBeEnabled();
  let reachedConfirm = false;
  for (let hop = 0; hop < 20 && !reachedConfirm; hop += 1) {
    await page.keyboard.press('Tab');
    reachedConfirm = await confirmButton.evaluate((element) => element === document.activeElement);
  }
  expect(reachedConfirm, 'Tab 到不了投票确认按钮').toBe(true);

  const clicks = await watchClicks(confirmButton);
  const remaining = observeUntil - Date.now();
  if (remaining > 0) await page.waitForTimeout(remaining);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await clicks(), '回车仍按住，不能点击投票确认').toBe(0);
  await expect(confirmButton).toBeFocused();
  await expect(voteButton).toHaveAttribute('aria-pressed', 'true');
  page.off('request', onReq);
  expect(submittedEarly, '回车没松开，不能替我投票').toBe(false);

  // 核对本人选中的目标，不能仅凭其他动作返回 200 判定成功（评审 C-143）。
  const target = Number((await voteButton.getAttribute('aria-label'))?.match(/\d+/)?.[0]);
  const submitted = page.waitForResponse(
    (response) =>
      response.url().includes('/actions') &&
      response.request().method() === 'POST' &&
      response.status() === 200,
    { timeout: 25_000 },
  );
  await page.keyboard.press('Enter');
  expect(await clicks()).toBe(1);
  await verifyTicketAtReplay(page, await submitted, target, '我来说一句。');
}

export async function speakByKeyboard({ page }: { page: Page }) {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1100, height: 800 });
  await openWithShortNarration(page, '/?seed=13');

  // 等到轮到玩家（脚本 AI 会很快说完前面几位；夜间行动也点掉）
  await waitForMyTurn(page, 90_000);
  const box = page.getByLabel('你的发言');

  // 真的用 Tab 走到输入框，而不是 focus()（评审 C-119 的同一条要求）
  let reached = false;
  for (let hop = 0; hop < 40 && !reached; hop += 1) {
    await page.keyboard.press('Tab');
    reached = await box.evaluate((element) => element === document.activeElement);
  }
  expect(reached, 'Tab 到不了发言框').toBe(true);

  const actions: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/actions') && request.method() === 'POST')
      actions.push(request.postDataJSON().action.type);
  });
  await page.keyboard.type('我觉得 2 号像狼。');
  await page.keyboard.down('Shift');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Shift');
  for (const name of ['发言', '过']) {
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('我觉得 2 号像狼。\n');
  expect(actions).toEqual([]);

  // 删掉换行，再次主动回车。服务器回执中必须恰有本轮这句发言。
  await page.keyboard.press('Backspace');
  const received = page.waitForResponse((r) => r.url().endsWith('/actions'));
  await page.keyboard.press('Enter');
  const response = await received;
  expect(response.status()).toBe(200);
  const { expectedVersion } = response.request().postDataJSON() as { expectedVersion: number };
  const { events } = (await response.json()) as {
    events: { seq: number; type: string; payload: { seat?: number } }[];
  };
  expect(
    events.filter((e) => e.seq > expectedVersion && e.type === 'SPEECH' && e.payload.seat === 1),
  ).toMatchObject([{ payload: { text: '我觉得 2 号像狼。' } }]);
  await expect(box).toBeHidden({ timeout: 10_000 });
  expect(actions).toEqual(['SPEECH']);
}
