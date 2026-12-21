import { checkConfirmHistory, checkVisibleHistory } from './readable-history';
import { expect, test, type Page } from '@playwright/test';

import { startFromHome, waitForMyTurn } from './helpers';

/** 让浏览器语音的完成时机由测试控制，避免依赖宿主系统语音包。 */
async function installSpeech(page: Page, startAuto: boolean) {
  await page.addInitScript((initialAuto) => {
    let speaking = false;
    let auto = initialAuto;
    let last: { onend?: (() => void) | null } | null = null;
    let count = 0;
    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const synth = {
      get speaking() {
        return speaking && !auto;
      },
      getVoices: () => [],
      speak(utterance: FakeUtterance) {
        count += 1;
        last = utterance;
        speaking = true;
      },
      cancel() {
        speaking = false;
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: FakeUtterance,
    });
    Object.defineProperty(window, '__voiceCount', { configurable: true, get: () => count });
    Object.defineProperty(window, '__enableAuto', {
      configurable: true,
      value: () => {
        auto = true;
      },
    });
    Object.defineProperty(window, '__holdVoice', {
      configurable: true,
      value: () => {
        auto = false;
      },
    });
    Object.defineProperty(window, '__finishVoice', {
      configurable: true,
      value: () => {
        speaking = false;
        last?.onend?.();
      },
    });
  }, startAuto);
}

test('语音队列显示时输入区隐藏，点击推进后可回到真人输入', async ({ page }) => {
  test.setTimeout(120_000);
  await installSpeech(page, false);
  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible({ timeout: 30_000 });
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

  // 假 speechSynthesis 的 speaking 一直是 true：自动推进不会发生，必须点击。
  await page.waitForTimeout(800);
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
    await page.evaluate(() => (window as unknown as { __finishVoice: () => void }).__finishVoice());
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => (window as unknown as { __enableAuto: () => void }).__enableAuto());

  let gateLeak = false;
  let polling = true;
  const gateWatcher = (async () => {
    while (polling) {
      if ((await stage.count()) > 0 && (await page.getByLabel('你的发言').count()) > 0) {
        gateLeak = true;
      }
      await page.waitForTimeout(100);
    }
  })();
  try {
    await waitForMyTurn(page, 45_000);
  } finally {
    polling = false;
    await gateWatcher;
  }
  expect(gateLeak).toBe(false);
  await expect(page.getByLabel('你的发言')).toBeVisible();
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

test('RFC-026 · 只听不点，狼队讨论照常到期，原话仍在播时可以选刀口', async ({ page }) => {
  await installSpeech(page, false);
  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await page.getByRole('button', { name: '知道了' }).click();
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toContainText('狼队讨论');
  // e2e 狼聊与狼票各 3 秒。若错误上报 blocked，狼聊将一直停在整轮时长。
  const target = page.getByRole('button', { name: /^选 \d+ 号$/ }).first();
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
});

for (const role of ['wolf', 'villager'] as const) {
  test(`RFC-032 · ${role === 'wolf' ? '狼人' : '村民'}手机听长发言、展开记录和静音后，上一位的正文都能读`, async ({
    page,
  }) => {
    await installSpeech(page, false);
    await page.setViewportSize({ width: 360, height: 720 });
    const speech = (seq: number, seat: number, text: string) => ({
      gameId: 'long-speech',
      seq,
      ts: seq,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat, text },
    });
    const events = [
      speech(2, 5, '我先说我的判断。昨天 8 号出局，我想听听 1 号接下来怎么说。'),
      speech(
        3,
        4,
        '我观察到前后两轮站边有很明显的变化，想请一号重新解释一下昨天那一票是怎么想的。'.repeat(6),
      ),
    ];
    let ready = false;
    await page.route('**/api/games/long-speech**', (route) => {
      if (!route.request().url().endsWith('/long-speech')) return route.fulfill({ status: 204 });
      return route.fulfill({
        json: {
          version: ready ? 3 : 1,
          seed: 13,
          ai: { mode: 'scripted', model: null },
          timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 89 },
          view: {
            self: { seat: 1, role, alive: true, personaId: null },
            phase: 'DAY_SPEECH',
            day: 2,
            aliveSeats: [1, 2, 3, 4, 5],
            deadSeats: [6, 7, 8, 9],
            sheriffSeat: 5,
            badge: 'held',
            pending: ready ? 'speak' : null,
            publicEvents: [
              {
                gameId: 'long-speech',
                seq: 1,
                ts: 1,
                type: 'DAY_STARTED',
                visibleTo: 'public',
                payload: { day: 2, diedLastNight: [8], speechStartSeat: 5 },
              },
              ...(ready ? events : []),
            ],
            privateEvents: [],
            legalTargets: [],
            knowledge: {
              teammates: role === 'wolf' ? [3, 9] : [],
              checks: [],
              potions: { heal: 'used', poison: 'used' },
              canShoot: false,
              knownKillTarget: null,
            },
          },
        },
      });
    });
    await page.goto('/?game=long-speech');
    await page.getByRole('alertdialog').getByRole('button', { name: '知道了' }).click();
    ready = true;
    const stage = page.getByRole('region', { name: '当前发言' });
    await stage.getByRole('button', { name: '下一条' }).click();
    await expect(stage).toContainText('我观察到前后两轮');
    await expect(page.locator('.feed__text')).toHaveText([
      '我先说我的判断。昨天 8 号出局，我想听听 1 号接下来怎么说。',
    ]);
    await page.evaluate(() => document.fonts.ready);
    if (role === 'wolf')
      await expect(page.getByRole('button', { name: /自曝身份/ })).toBeInViewport({ ratio: 1 });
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
