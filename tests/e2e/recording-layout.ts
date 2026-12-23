import { expect, type Page } from '@playwright/test';
import { checkKeyboardFocus, openDecision } from './action-keys';
import { paint } from './mobile-reading';
import { installRecognition, openLongSpeech, type MockSpeechControl } from './speech-fixture';
import {
  closeJournal,
  openJournal,
  checkVisibleHistory,
  openVisibleMenu,
  reachable,
  readableLine,
} from './readable-history';

const previewAt = async (page: Page, length: number) => {
  const words = '先听一圈再决定投给谁。'.repeat(30).slice(0, length - 1) + '完';
  await page.evaluate(
    (text) =>
      (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitInterim(
        text,
      ),
    words,
  );
  const preview = page.locator('.voice-input__preview');
  await expect(preview).toHaveText('正在识别：' + words);
  await reachable(preview);
  await reachable(page.getByRole('button', { name: '停止录音' }));
  await reachable(page.getByRole('button', { name: '菜单（ESC）' }));
  await reachable(page.getByRole('button', { name: /^(展开|收起)记录/ }));
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  return preview;
};

/** 预览已有焦点时转屏，不再按一次 Tab，也不由定位器代为滚动。 */
async function rotatePreview(page: Page) {
  const preview = page.locator('.voice-input__preview');
  await page.getByRole('button', { name: '停止录音' }).focus();
  await page.keyboard.press('Tab');
  await expect(preview).toBeFocused();
  for (const edge of ['End', 'Home']) {
    const offset = () =>
      preview.evaluate(
        (el, end) =>
          Math.abs(end ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop),
        edge === 'End',
      );
    await page.keyboard.press(edge);
    await expect.poll(offset).toBeLessThan(2);
    for (const size of [
      { width: 360, height: 320 },
      { width: 720, height: 360 },
    ]) {
      await page.setViewportSize(size);
      await paint(page);
      await checkKeyboardFocus(preview);
      await reachable(preview);
      expect(await offset(), '转屏时保留预览首尾').toBeLessThan(2);
    }
  }
}

export async function readWhileRecording({ page }: { page: Page }) {
  await installRecognition(page);
  const actions: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/actions')) actions.push(r.url());
  });
  const stage = await openLongSpeech(page, 'wolf');
  await stage.getByRole('button', { name: '快进本轮' }).click();
  const draft = page.getByLabel('你的发言');
  await draft.fill('我认为');
  await page.getByRole('button', { name: '语音输入' }).click();
  for (const length of [15, 150, 240, 290, 300, 301]) {
    const preview = await previewAt(page, length);
    await expect(draft).toHaveValue('我认为');
    await openJournal(page);
    expect(await readableLine(page, 'any'), '临时结果增长到 ' + length + ' 字').toBe(true);
    await closeJournal(page);
    if (length === 301) {
      await preview.focus();
      await expect(preview).toBeFocused();
      await preview.press('End');
      await expect
        .poll(() =>
          preview.evaluate(
            (el) => el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2,
          ),
        )
        .toBe(true);
      await preview.press('Home');
      await expect.poll(() => preview.evaluate((el) => el.scrollTop)).toBe(0);
    }
  }
  for (const height of [640, 568, 720]) {
    await page.setViewportSize({ width: 360, height });
    await checkVisibleHistory(page);
    await reachable(draft);
    await reachable(page.locator('.voice-input__preview'));
    await page.getByRole('button', { name: /自曝身份/ }).click();
    const confirm = page.getByRole('group', { name: '确认自曝' });
    await reachable(confirm);
    await openJournal(page);
    await reachable(page.locator('.feed__list'));
    await expect.poll(() => readableLine(page, 'last')).toBe(true);
    await closeJournal(page);
    await confirm.getByRole('button', { name: '取消' }).click();
  }
  const stop = page.getByRole('button', { name: '停止录音' });
  for (const [width, height] of [
    [568, 320],
    [720, 360],
  ] as const) {
    await page.setViewportSize({ width, height });
    await stop.focus();
    await page.keyboard.press('Tab');
    const preview = page.locator('.voice-input__preview');
    await paint(page);
    await checkKeyboardFocus(preview);
    await reachable(preview);
    await reachable(stop);
    await reachable(draft);
    await page.keyboard.press('Shift+Tab');
    await paint(page);
    await checkKeyboardFocus(stop);
  }
  await rotatePreview(page);
  await page.setViewportSize({ width: 360, height: 720 });
  await stop.click();
  await expect(page.locator('.voice-input__preview')).toHaveCount(0);
  await expect(draft).toHaveValue('我认为');
  await draft.fill('');
  await page.setViewportSize({ width: 360, height: 568 });
  await openJournal(page);
  await closeJournal(page);
  await page.getByRole('button', { name: '语音输入' }).click();
  const active = await previewAt(page, 150);
  await checkVisibleHistory(page);
  await stop.focus();
  await page.keyboard.press('Tab');
  await checkKeyboardFocus(active);
  await page.evaluate(() =>
    (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitError(
      'network',
    ),
  );
  await expect(page.locator('.voice-input__error')).toBeVisible();
  await checkKeyboardFocus(page.getByRole('button', { name: '语音输入' }));
  await expect(page.locator('.voice-input__preview')).toHaveCount(0);
  await expect(draft).toHaveValue('');
  expect(actions).toEqual([]);
}

export async function recordOtherTurns({ page }: { page: Page }) {
  await installRecognition(page);
  for (const phase of ['last-words', 'sheriff-speech', 'chat'] as const) {
    await page.setViewportSize({ width: 360, height: 568 });
    const { actions } = await openDecision(page, phase);
    const draft = page.locator(phase === 'chat' ? '#wolf-chat' : '#speech');
    await draft.fill('先等一下');
    await page.getByRole('button', { name: '语音输入' }).click();
    for (const size of [
      { width: 360, height: 568 },
      { width: 1366, height: 768 },
    ]) {
      await page.setViewportSize(size);
      await previewAt(page, 300);
      await reachable(draft);
      await openVisibleMenu(page);
    }
    await page.getByRole('button', { name: '停止录音' }).click();
    await expect(page.locator('.voice-input__preview')).toHaveCount(0);
    await expect(draft).toHaveValue('先等一下');

    const record = page.getByRole('button', { name: '语音输入' });
    await record.click();
    const preview = await previewAt(page, 300);
    await preview.focus();
    await preview.press('Home');
    await expect.poll(() => preview.evaluate((el) => el.scrollTop)).toBe(0);
    await page.evaluate(() =>
      (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitFinal(
        '再听听。',
      ),
    );
    await expect(preview).toHaveCount(0);
    await expect(draft).toHaveValue('先等一下再听听。');
    await checkKeyboardFocus(record);

    await record.click();
    await previewAt(page, 150);
    await draft.focus();
    await page.evaluate(() =>
      (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitError(
        'network',
      ),
    );
    await expect(page.locator('.voice-input__error')).toBeVisible();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue('先等一下再听听。');
    expect(actions).toEqual([]);
  }
}
