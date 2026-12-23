import { verifyTicketAtReplay } from './ticket-at-replay';
import { checkConfirmHistory, checkVisibleHistory } from './readable-history';
import { expect, test, type Page } from '@playwright/test';

import { dismissResultModal, startFromHome, waitForMyTurn } from './helpers';

import { installSpeech, openLongSpeech } from './speech-fixture';
import { exclusive, realTime } from './scheduling';

test.describe.configure({ mode: 'parallel', ...realTime });

test('语音队列显示时输入区隐藏，点击推进后可回到真人输入', async ({ page }) => {
  test.setTimeout(120_000);
  await installSpeech(page, false);
  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
  await dismissResultModal(page);
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible({ timeout: 30_000 });
  // 两次跨进程查询可能横跨换人瞬间。让同一次 DOM 观察同时检查两个入口。
  const guard = await page.evaluateHandle(() => {
    const state = { stage: false, input: false, overlap: false };
    const inspect = () => {
      const current = document.querySelector('[role="region"][aria-label="当前发言"]');
      const box = document.querySelector<HTMLTextAreaElement>('#speech');
      const input = box?.labels?.[0]?.textContent?.trim() === '你的发言';
      if (current) state.stage = true;
      if (input) state.input = true;
      if (current && input) state.overlap = true;
    };
    const observer = new MutationObserver(inspect);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    inspect();
    return { state, observer, inspect };
  });
  await expect(page.getByLabel('你的发言')).toHaveCount(0);

  // 回归锁：Galgame 立绘舞台不得被下方 .feed 挤压裁切，立绘与全部工具栏按钮必须完整可见且可命中
  const stageLayout = await page.evaluate(() => {
    const stageEl = document.querySelector('.galgame-stage');
    const portraitEl = document.querySelector('.galgame-stage .char-portrait');
    const toolbarEl = document.querySelector('.galgame-stage__toolbar');
    const buttons = Array.from(document.querySelectorAll('.galgame-stage__toolbar button'));
    if (stageEl === null || portraitEl === null || toolbarEl === null) return null;
    const sRect = stageEl.getBoundingClientRect();
    const pRect = portraitEl.getBoundingClientRect();
    const tRect = toolbarEl.getBoundingClientRect();
    const allButtonsHit = buttons.every((btn) => {
      const r = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && (hit === btn || btn.contains(hit));
    });
    return {
      overflowY: stageEl.scrollHeight - stageEl.clientHeight,
      portraitClipped: pRect.bottom > sRect.bottom + 1,
      toolbarClipped: tRect.bottom > sRect.bottom + 1,
      buttonCount: buttons.length,
      allButtonsHit,
    };
  });
  expect(stageLayout).not.toBeNull();
  expect(stageLayout?.overflowY).toBeLessThanOrEqual(2);
  expect(stageLayout?.portraitClipped).toBe(false);
  expect(stageLayout?.toolbarClipped).toBe(false);
  expect(stageLayout?.buttonCount).toBe(4);
  expect(stageLayout?.allButtonsHit).toBe(true);

  // 等应用实际检查过一次播放状态，再确认尚未播放完的第一句没有被跳过。
  await page.waitForFunction(
    () => (window as unknown as { __voiceProbes: number }).__voiceProbes > 0,
    undefined,
    { timeout: 3_000 },
  );
  expect(
    await page.evaluate(() => (window as unknown as { __voiceCount: number }).__voiceCount),
  ).toBe(1);
  await stage.locator('.galgame-stage__surface').click();
  await page.waitForFunction(
    () => (window as unknown as { __voiceCount: number }).__voiceCount >= 2,
    undefined,
    { timeout: 3_000 },
  );

  // 手动结束当前 utterance，逐句清完队列（最多 30 句）。
  for (let i = 0; i < 30; i += 1) {
    if ((await stage.count()) === 0) break;
    const previous = await page.evaluate(() => {
      const voice = window as unknown as { __voiceCount: number; __finishVoice: () => void };
      const count = voice.__voiceCount;
      voice.__finishVoice();
      return count;
    });
    await page.waitForFunction(
      (count) =>
        (window as unknown as { __voiceCount: number }).__voiceCount > count ||
        !document.querySelector('[role="region"][aria-label="当前发言"]'),
      previous,
      { timeout: 3_000 },
    );
  }
  await page.evaluate(() => (window as unknown as { __enableAuto: () => void }).__enableAuto());

  try {
    await waitForMyTurn(page, 45_000);
    await expect(page.getByLabel('你的发言')).toBeVisible();
    const observed = await guard.evaluate(({ state, inspect }) => {
      inspect();
      return state;
    });
    expect(observed).toEqual({ stage: true, input: true, overlap: false });
  } finally {
    await guard.evaluate(({ observer }) => observer.disconnect());
    await guard.dispose();
  }
});

async function reachVoteWithSpeech(page: Page) {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 720 });
  await installSpeech(page, true);
  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await waitForMyTurn(page);
  await page.evaluate(() => (window as unknown as { __holdVoice: () => void }).__holdVoice());
  const votes: number[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/actions')) return;
    const body = request.postDataJSON() as { action: { type: string; target: number } };
    if (body.action.type === 'VOTE') votes.push(body.action.target);
  });
  const box = page.getByLabel('你的发言');
  await box.fill('等最后几位说完我再投。');
  await box.press('Enter');
  await expect(page.locator('header.status').getByText('投票', { exact: true })).toBeVisible({
    timeout: 30_000,
  });

  // 不调用清队列或滚屏的辅助函数。必须先观察投票期还有台词的自然落点。
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible();
  await expect(stage).toContainText(/还有 [1-9]\d* 条/);
  const candidates = page.getByRole('button', { name: /^投 \d+ 号$/ });
  await expect(candidates).toHaveCount(0);
  await expect(page.getByRole('button', { name: '弃权' })).toHaveCount(0);
  const skip = stage.getByRole('button', { name: '快进本轮' });
  await expect(skip).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('听完或快进后，就能投票')).toBeVisible();
  return { stage, candidates, skip, votes };
}

test('RFC-026 · 手机到投票时仍有发言，快进只放行，改选并确认才投一票', async ({ page }) => {
  const { stage, candidates, skip, votes } = await reachVoteWithSpeech(page);
  await stage.getByRole('button', { name: '下一条' }).click();
  await expect(candidates).toHaveCount(0);
  await skip.click();
  await expect(stage).toHaveCount(0);
  await expect(candidates.first()).toBeEnabled();
  await candidates.first().click();
  await candidates.nth(1).click();
  const choice = Number((await candidates.nth(1).getAttribute('aria-label'))?.match(/\d+/)?.[0]);
  const confirm = page.getByRole('button', { name: `确认投给 ${choice} 号` });
  await expect(confirm).toBeEnabled();
  expect(votes).toEqual([]);
  const response = page.waitForResponse(
    (res) => res.url().endsWith('/actions') && res.request().method() === 'POST',
  );
  await confirm.click();
  const result = await response;
  expect(result.status()).toBe(200);
  const body = (await result.json()) as { events: { type: string; payload: unknown }[] };
  expect(body.events).toContainEqual(
    expect.objectContaining({ type: 'VOTE_CAST', payload: { seat: 1, target: choice } }),
  );
  await expect(page.getByRole('region', { name: '投票' })).toHaveCount(0);
  expect(votes).toEqual([choice]);
  await verifyTicketAtReplay(page, result, choice, '等最后几位说完我再投。');
});

test('RFC-026 · 等待播报时狼人仍可确认自曝，白天结束且没有代投', async ({ page }) => {
  const { votes } = await reachVoteWithSpeech(page);
  await page.getByRole('button', { name: /自曝身份/ }).click();
  const gameId = new URL(page.url()).searchParams.get('game');
  if (!gameId) throw Error('缺少待观战的局号');
  const observation = '/__e2e/games/' + encodeURIComponent(gameId) + '/second-night';
  await page.request.put(observation, { failOnStatusCode: true });
  try {
    const submitted = page.waitForResponse(
      (res) => res.url().endsWith('/actions') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: '确认自曝' }).click();
    const result = await submitted;
    expect(result.status()).toBe(200);
    expect((await result.json()).events).toContainEqual(
      expect.objectContaining({ type: 'SELF_EXPOSE', payload: { seat: 1 } }),
    );
    await expect(page.locator('header.status')).toContainText('第 2 夜');
    await expect(page.getByText(/你已出局，正在观战/)).toBeVisible();
    await expect(page.getByRole('region', { name: '投票' })).toHaveCount(0);
    expect(votes).toEqual([]);
  } finally {
    await page.request.delete(observation, { failOnStatusCode: true });
  }
});

test(
  'RFC-026 · 只听不点，狼队讨论照常到期，原话仍在播时可以选刀口',
  exclusive,
  async ({ page }) => {
    await installSpeech(page, false);
    await page.goto('/?home=1&seed=13');
    await startFromHome(page);
    await page.getByRole('button', { name: '知道了' }).click();
    const stage = page.getByRole('region', { name: '当前发言' });
    await expect(stage).toContainText('狼队讨论');
    // 狼聊与狼票各保留一秒，专测到期结算。这里不使用普通局的主动准备。
    const target = page.getByRole('button', { name: /^选 \d+ 号$/ }).first();
    // 按绘制帧观察狼票入口，避免自动重试的退避间隔占掉短暂的选票时间。
    await page.waitForFunction(
      () => document.querySelector('.night button[aria-label^="选 "]:enabled') !== null,
      undefined,
      { timeout: 8_000 },
    );
    await expect(target).toBeEnabled({ timeout: 8_000 });
    await expect(stage).toContainText('狼队讨论');
    const selected = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().endsWith('/actions'),
    );
    await target.click();
    const response = await selected;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().action).toMatchObject({
      type: 'WOLF_VOTE',
      confirmed: false,
    });
    await expect(page.getByRole('button', { name: '确认', exact: true })).toBeEnabled();
    // 不手动确认。等页面自己的轮询带回服务器在截止点确认的那一票。
    const gameUrl = response.url().slice(0, -'/actions'.length);
    await page.waitForResponse(
      async (res) => {
        if (res.url() !== gameUrl || res.request().method() !== 'GET') return false;
        const { view } = await res.json();
        return view.privateEvents.some(
          (event: { type: string; payload: { seat?: number } }) =>
            event.type === 'WOLF_VOTE_CONFIRMED' && event.payload.seat === 1,
        );
      },
      { timeout: 8_000 },
    );
    await expect(stage).toContainText('狼队讨论');
  },
);

for (const role of ['wolf', 'villager'] as const) {
  test(`RFC-032 · ${role === 'wolf' ? '狼人' : '村民'}手机听长发言、展开记录和静音后，上一位的正文都能读`, async ({
    page,
  }) => {
    const stage = await openLongSpeech(page, role);
    await checkVisibleHistory(page);
    // 跨过短屏断点时，长发言也不能把列表底端挤出主区。
    await page.setViewportSize({ width: 360, height: 701 });
    await checkVisibleHistory(page);
    // 地址栏展开后视口变矮，旧记录不能只剩署名。
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await checkVisibleHistory(page);
    if (role === 'wolf') await checkConfirmHistory(page);
    for (const button of await stage.getByRole('button').all())
      await expect(button).toBeInViewport({ ratio: 1 });
    await stage.getByRole('button', { name: '静音', exact: true }).click();
    await expect(page.getByLabel('你的发言')).toBeVisible();
    await checkVisibleHistory(page);
  });
}
