import { expect, type Page } from '@playwright/test';

/** 让浏览器语音的完成时机由测试控制，避免依赖宿主系统语音包。 */
export async function installSpeech(page: Page, startAuto: boolean) {
  await page.addInitScript((initialAuto) => {
    let speaking = false;
    let auto = initialAuto;
    let last: { onend?: (() => void) | null } | null = null;
    let count = 0;
    let probes = 0;
    let frame: number | undefined;
    const cancelEnd = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    const finish = () => {
      cancelEnd();
      speaking = false;
      last?.onend?.();
    };
    // 普通准备阶段逐帧结束，不再让每一句都等应用的 500ms 播放状态检查。
    const scheduleEnd = () => {
      cancelEnd();
      if (!auto || !speaking) return;
      const current = last;
      frame = requestAnimationFrame(() => {
        if (auto && speaking && last === current) finish();
      });
    };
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
        if (speaking) probes += 1;
        return speaking;
      },
      getVoices: () => [],
      speak(utterance: FakeUtterance) {
        count += 1;
        last = utterance;
        speaking = true;
        scheduleEnd();
      },
      cancel() {
        cancelEnd();
        speaking = false;
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: FakeUtterance,
    });
    Object.defineProperty(window, '__voiceCount', { configurable: true, get: () => count });
    Object.defineProperty(window, '__voiceProbes', { configurable: true, get: () => probes });
    Object.defineProperty(window, '__enableAuto', {
      configurable: true,
      value: () => {
        auto = true;
        scheduleEnd();
      },
    });
    Object.defineProperty(window, '__holdVoice', {
      configurable: true,
      value: () => {
        auto = false;
        cancelEnd();
      },
    });
    Object.defineProperty(window, '__finishVoice', { configurable: true, value: finish });
  }, startAuto);
}

export interface MockSpeechControl {
  emitInterim(text: string): void;
  emitFinal(text: string): void;
  emitError(error: string): void;
}

export async function installRecognition(page: Page) {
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
}

export async function openLongSpeech(
  page: Page,
  role: 'wolf' | 'villager',
  next: 'self' | 'thinking' = 'self',
  marked = false,
) {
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
  const previous = marked
    ? '我先过。'
    : '我先说我的判断。昨天 8 号出局，我想听听 1 号接下来怎么说。';
  const events = [
    speech(2, next === 'self' ? 5 : 2, previous),
    ...(marked
      ? [
          {
            gameId: 'long-speech',
            seq: 3,
            ts: 3,
            visibleTo: 'public',
            type: 'DEGRADED',
            payload: { seat: 2, fallbackText: previous, phase: 'DAY_SPEECH', reason: 'timeout' },
          },
        ]
      : []),
    speech(
      marked ? 4 : 3,
      next === 'self' ? 4 : 3,
      '我观察到前后两轮站边有很明显的变化，想请一号重新解释一下昨天那一票是怎么想的。'.repeat(6),
    ),
  ];
  let ready = false;
  await page.route('**/api/games/long-speech**', (route) => {
    if (!route.request().url().endsWith('/long-speech')) return route.fulfill({ status: 204 });
    return route.fulfill({
      json: {
        version: ready ? 1 + events.length : 1,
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
          pending: ready && next === 'self' ? 'speak' : null,
          publicEvents: [
            {
              gameId: 'long-speech',
              seq: 1,
              ts: 1,
              type: 'DAY_STARTED',
              visibleTo: 'public',
              payload: { day: 2, diedLastNight: [8], speechStartSeat: next === 'self' ? 5 : 2 },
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
  await expect(page.locator('.feed__text')).toHaveText([previous]);
  await page.evaluate(() => document.fonts.ready);
  if (role === 'wolf')
    await expect(page.getByRole('button', { name: /自曝身份/ })).toBeInViewport({ ratio: 1 });
  return stage;
}
