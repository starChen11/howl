import { expect, test } from '@playwright/test';

import { waitForMyTurn } from './helpers';
import { openWithShortNarration } from './short-narration';

/**
 * RFC-028 AC-7 / AC-9：玩家语音输入端到端主路径（注入假 SpeechRecognition，不请求真实麦克风）。
 *
 * 验证：手打半句 → 点「语音输入」→ 实时预览 → 最终结果追加拼接且不自动提交 →
 * 识别网络报错给出中文提示且保留草稿不阻塞打字 → 手动提交成功；1280×800 与 360×720 零横滚。
 */

interface MockSpeechControl {
  emitInterim(text: string): void;
  emitFinal(text: string): void;
  emitError(error: string): void;
}

test.describe('RFC-028 玩家语音输入（F61）', () => {
  test('真浏览器主路径：实时预览、续拼草稿不自动提交、报错中文降级且不阻塞打字，双视口零横滚', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    await page.addInitScript(() => {
      type RecognitionLike = {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: ((event: unknown) => void) | null;
        onerror: ((event: { error: string }) => void) | null;
        onend: (() => void) | null;
        start(): void;
        stop(): void;
        abort(): void;
      };
      const instances: RecognitionLike[] = [];
      class FakeSpeechRecognition implements RecognitionLike {
        lang = '';
        interimResults = false;
        continuous = false;
        onresult: ((event: unknown) => void) | null = null;
        onerror: ((event: { error: string }) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          instances.push(this);
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      const w = window as unknown as {
        SpeechRecognition?: unknown;
        __howlMockSpeech?: MockSpeechControl;
      };
      w.SpeechRecognition = FakeSpeechRecognition;
      w.__howlMockSpeech = {
        emitInterim(text: string) {
          instances.at(-1)?.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: false, 0: { transcript: text } }],
          });
        },
        emitFinal(text: string) {
          const active = instances.at(-1);
          active?.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: text } }],
          });
          active?.onend?.();
        },
        emitError(error: string) {
          const active = instances.at(-1);
          active?.onerror?.({ error });
          active?.onend?.();
        },
      };
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await openWithShortNarration(page, '/?seed=13');
    await waitForMyTurn(page, 90_000);

    const box = page.getByLabel('你的发言');
    const voiceBtn = page.getByRole('button', { name: '语音输入' });
    await expect(voiceBtn).toBeVisible();
    await expect(voiceBtn).toBeEnabled();

    // 校验 1280×800 与 360×720 双视口下输入区与语音按钮无横向溢出且不裁切
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 360, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      const metrics = await page.evaluate(() => {
        const overflow =
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const btn = Array.from(document.querySelectorAll('button')).find(
          (el) => el.textContent?.trim() === '语音输入',
        );
        const rect = btn?.getBoundingClientRect();
        return {
          overflow,
          hasRect: rect !== undefined && rect.width > 0 && rect.height > 0,
          withinWidth: rect !== undefined && rect.left >= 0 && rect.right <= window.innerWidth + 1,
        };
      });
      expect(metrics.overflow, `${vp.width}px 出现横向滚动`).toBeLessThanOrEqual(0);
      expect(metrics.hasRect, `${vp.width}px 语音按钮不可见`).toBe(true);
      expect(metrics.withinWidth, `${vp.width}px 语音按钮超出视口宽度`).toBe(true);
    }

    await page.setViewportSize({ width: 1280, height: 800 });

    // 1) 手打前半句，再点击「语音输入」
    await box.fill('我先说一句：');
    await voiceBtn.click();
    const stopBtn = page.getByRole('button', { name: '停止录音' });
    await expect(stopBtn).toBeVisible();
    await expect(stopBtn).toHaveAttribute('aria-pressed', 'true');

    // 2) 实时临时结果只进预览胶囊，不提交
    await page.evaluate(() => {
      (window as unknown as { __howlMockSpeech?: MockSpeechControl }).__howlMockSpeech?.emitInterim(
        '3号有点',
      );
    });
    await expect(page.locator('.voice-input__preview')).toContainText('正在识别：3号有点');
    await expect(box).toHaveValue('我先说一句：');

    // 3) 最终结果追加拼接在草稿后，绝不自动提交
    await page.evaluate(() => {
      (window as unknown as { __howlMockSpeech?: MockSpeechControl }).__howlMockSpeech?.emitFinal(
        '3号发言很可疑。',
      );
    });
    await expect(page.locator('.voice-input__preview')).toHaveCount(0);
    await expect(box).toHaveValue('我先说一句：3号发言很可疑。');
    await expect(box).toBeVisible();

    // 4) 再次语音输入遇到 network 失败 → 中文报错（无裸英文码），保留草稿，仍可继续打字并提交
    await page.getByRole('button', { name: '语音输入' }).click();
    await page.evaluate(() => {
      (window as unknown as { __howlMockSpeech?: MockSpeechControl }).__howlMockSpeech?.emitError(
        'network',
      );
    });
    const alert = page.locator('.voice-input__error');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('暂时无法连接');
    await expect(alert).not.toContainText('network');
    await expect(box).toHaveValue('我先说一句：3号发言很可疑。');

    // 5) 继续补打几个字并手动点「发言」成功提交
    await box.fill('我先说一句：3号发言很可疑。建议今天出3号。');
    const submitted = page.waitForResponse(
      (response) =>
        response.url().includes('/actions') &&
        response.request().method() === 'POST' &&
        response.status() === 200,
      { timeout: 25_000 },
    );
    await page.getByRole('button', { name: '发言', exact: true }).click();
    await submitted;
    await expect(box).toBeHidden({ timeout: 10_000 });
  });
});
