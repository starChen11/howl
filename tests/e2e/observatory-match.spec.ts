import { expect, test, type Page } from '@playwright/test';
import {
  dismissResultModal,
  nextFrame,
  passLastWords,
  passNight,
  passSheriffElection,
  startFromHome,
  waitForMyTurn,
} from './helpers';
import { installSpeech } from './speech-fixture';
import { realTime } from './scheduling';

// 从两端跑同一副牌。只在自动化环境控制逐句播完的时刻，计票、回合与补听由牌桌自己推进。
async function backgroundAndReturn(page: Page) {
  const protocol = await page.context().newCDPSession(page);
  try {
    await protocol.send('Page.setWebLifecycleState', { state: 'frozen' });
    await protocol.send('Page.setWebLifecycleState', { state: 'active' });
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
  } finally {
    await protocol.detach();
  }
}
async function playToCurtain(page: Page) {
  const curtain = page.getByRole('region', { name: '终局翻牌谢幕' });
  const speech = page.getByLabel('你的发言');
  for (let i = 0; i < 1000; i++) {
    if (await curtain.isVisible()) return;
    await dismissResultModal(page);
    if (await passLastWords(page)) continue;
    if (await speech.isVisible()) {
      await speech.fill('这一轮我先听票型。');
      await speech.press('Enter');
      await expect(speech).toBeHidden();
      continue;
    }
    if (await passSheriffElection(page)) continue;
    if (await passNight(page)) continue;
    await nextFrame(page);
  }
  throw Error('没有走到谢幕');
}
for (const size of [
  { width: 1366, height: 768 },
  { width: 360, height: 720 },
]) {
  test('观星室 · 从入座到谢幕 · ' + size.width, realTime, async ({ page }, info) => {
    test.setTimeout(90000);
    await page.setViewportSize(size);
    await installSpeech(page, true);
    const actions: { type: string; version: number }[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().endsWith('/actions')) return;
      const { action, expectedVersion } = request.postDataJSON();
      actions.push({ type: action.type, version: expectedVersion });
    });
    await page.goto('/?home=1&seed=13');
    await startFromHome(page);
    await waitForMyTurn(page);
    expect(actions.map((a) => a.type)).toContain('SHERIFF_SIGNUP');
    await page.evaluate(() => (window as unknown as { __holdVoice(): void }).__holdVoice());
    const box = page.getByLabel('你的发言');
    const draft = '听完这轮再选。';
    await box.fill(draft);
    const count = actions.length;
    await backgroundAndReturn(page);
    await expect(box).toHaveValue(draft);
    expect(actions).toHaveLength(count);
    await box.press('Enter');
    await expect(page.locator('.status__phase dd')).toHaveText('投票', { timeout: 30000 });
    const stage = page.getByRole('region', { name: '当前发言' });
    await expect(stage).toBeVisible();
    const cards = page.getByRole('button', { name: /^投 \d+ 号$/ });
    await expect(cards).toHaveCount(0);
    expect(actions.slice(count).map((a) => a.type)).toEqual(['SPEECH']);
    await page.evaluate(() => (window as unknown as { __enableAuto(): void }).__enableAuto());
    await expect(cards.first()).toBeEnabled();
    await cards.first().click();
    const confirm = page.getByRole('button', { name: /^确认投给 \d+ 号$/ });
    await expect(confirm).toBeEnabled();
    expect(actions).toHaveLength(count + 1);
    await confirm.click();
    await expect(page.getByRole('alertdialog')).toContainText(/号被放逐/, { timeout: 30000 });
    expect(actions.slice(count).map((a) => a.type)).toEqual(['SPEECH', 'VOTE']);
    await playToCurtain(page);
    await expect(page.getByRole('region', { name: '终局翻牌谢幕' })).toBeVisible();
    await page.screenshot({
      path: info.outputPath('谢幕-' + size.width + '.png'),
      animations: 'disabled',
    });
    expect(new Set(actions.map((a) => a.type + '/' + a.version)).size).toBe(actions.length);
    await info.attach('本人操作与版本', {
      body: JSON.stringify(actions),
      contentType: 'application/json',
    });
  });
}
