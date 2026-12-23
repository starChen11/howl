import type { Page } from '@playwright/test';

/**
 * 只用于不验收朗读时长的页面。每句保留一次异步结束事件，由应用自己推进队列、
 * 发送播放状态和放行输入。跨浏览器主路径、真实音频和语音队列测试不使用此入口。
 */
export async function openWithShortNarration(page: Page, url: string): Promise<void> {
  await page.addInitScript(() => {
    const queue: SpeechSynthesisUtterance[] = [];
    let frame: number | null = null;
    const synth = {
      get speaking() {
        return queue.length > 0;
      },
      getVoices() {
        return [];
      },
      speak(utterance: SpeechSynthesisUtterance) {
        queue.push(utterance);
        this.schedule();
      },
      schedule() {
        if (frame !== null || queue.length === 0) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          const utterance = queue.shift();
          if (utterance === undefined) return;
          utterance.dispatchEvent(
            new SpeechSynthesisEvent('end', { utterance, charIndex: utterance.text.length }),
          );
          this.schedule();
        });
      },
      cancel() {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        queue.length = 0;
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
  });
  await page.goto(url);
}
