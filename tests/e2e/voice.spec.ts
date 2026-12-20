import { expect, test } from '@playwright/test';

import { startFromHome, waitForMyTurn } from './helpers';

/**
 * RFC-025 AC10：Galgame 语音队列可推进，且播放期间不露出真人输入区。
 * 用真实 Chrome 的 speechSynthesis；未启用云端 TTS。
 */
test('语音队列显示时输入区隐藏，点击推进后可回到真人输入', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    let speaking = false;
    let auto = false;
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
    Object.defineProperty(window, '__finishVoice', {
      configurable: true,
      value: () => {
        speaking = false;
        last?.onend?.();
      },
    });
  });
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
