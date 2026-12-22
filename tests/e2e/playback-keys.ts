import { expect, type Page } from '@playwright/test';
import { installSpeech } from './speech-fixture';
import { reachable } from './readable-history';
import { checkKeyboardFocus } from './action-keys';

export async function playBatch(page: Page, blocked: boolean | 'invalid') {
  await installSpeech(page, false);
  if (blocked === true) {
    await page.addInitScript(() => {
      class Blocked {
        attempts = 0;
        play() {
          if (++this.attempts === 1)
            return Promise.reject(new DOMException('需要点击', 'NotAllowedError'));
          return new Promise<void>((resolve, reject) => {
            window.addEventListener(
              'old-audio',
              (e) => {
                const end = (e as CustomEvent<string>).detail;
                document.documentElement.dataset.oldAudio = end;
                if (end === 'played') resolve();
                else reject(new DOMException('播放失败', 'NotSupportedError'));
              },
              { once: true },
            );
          });
        }
        pause() {}
      }
      Object.defineProperty(window, 'Audio', { configurable: true, value: Blocked });
    });
  }
  const gameId = 'held-batch';
  const event = (seq: number, type: string, payload: object) => ({
    seq,
    type,
    payload,
    gameId,
    ts: seq,
    visibleTo: 'public',
  });
  const dawn = event(1, 'DAY_STARTED', { day: 2, diedLastNight: [8], speechStartSeat: 2 });
  const sentences = Array.from({ length: 6 }, (_, i) =>
    event(i + 2, 'SPEECH', {
      seat: i + 2,
      text: i === 0 ? '我想听听其他人的意见。'.repeat(15) : '这是第' + (i + 1) + '句。',
    }),
  );
  const tail = event(8, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 2 }] });
  const batch = [dawn, ...sentences, tail];
  let ready = false;
  const actions: unknown[] = [];
  await page.route('**/api/games/' + gameId + '**', (route) => {
    const request = route.request();
    const url = request.url();
    if (url.endsWith('/voice/synthesize')) return route.fulfill({ body: 'test-audio' });
    if (url.endsWith('/actions')) actions.push(request.postDataJSON());
    if (!url.endsWith('/' + gameId)) return route.fulfill({ status: 204 });
    return route.fulfill({
      json: {
        version: ready ? 8 : 1,
        voiceTts: blocked !== false,
        seed: 13,
        ai: { mode: 'scripted', model: null },
        timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 89 },
        view: {
          phase: 'DAY_SPEECH',
          day: 2,
          self: { seat: 1, role: 'villager', alive: true, personaId: null },
          pending: null,
          aliveSeats: [1, 2, 3, 4, 5, 6, 7],
          deadSeats: [8, 9],
          legalTargets: [],
          publicEvents: ready ? batch : [dawn],
          privateEvents: [],
          knowledge: {
            teammates: [],
            checks: [],
            potions: { heal: 'used', poison: 'used' },
            canShoot: false,
            knownKillTarget: null,
          },
        },
      },
    });
  });
  await page.goto('/?game=' + gameId);
  await page.getByRole('alertdialog').getByRole('button', { name: '知道了' }).click();
  ready = true;
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toContainText('还有 5 条');
  return { stage, actions };
}

export async function advanceWithEscape(page: Page, blocked: boolean) {
  const { stage, actions } = await playBatch(page, blocked);
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  const line = stage.locator('.galgame-stage__surface');
  const speaker = stage.locator('.voice-stage__speaker strong');
  const toolbar = stage.getByRole('toolbar');
  const advance = toolbar.getByRole('button', { name: blocked ? '点击开启声音' : '下一条' });
  await expect(advance).toBeVisible();
  // 同一局从 2 号听到 7 号，逐个切换焦点。松开才算一次新的跳句。
  const controls = [
    line,
    advance,
    toolbar.getByRole('button', { name: '快进本轮' }),
    toolbar.getByRole('button', { name: '自动推进' }),
    toolbar.getByRole('button', { name: '静音' }),
  ];
  for (const [index, control] of controls.entries()) {
    await expect(speaker).toHaveText(index + 2 + '号');
    await expect(advance).toBeVisible();
    await control.focus();
    await expect(control).toBeFocused();
    if (index < 2 && blocked) await page.keyboard.press(index === 0 ? 'Enter' : 'Space');
    await page.keyboard.down('Escape');
    await expect(menu).toHaveCount(0);
    await expect(speaker).toHaveText(index + 3 + '号');
    await expect(advance).toBeVisible();
    if (index < 2 && blocked) {
      const outcome = index === 0 ? 'played' : 'failed';
      // 让旧音频的回调实际返回，并观察更新后的帧，不能读取上一次的按钮。
      const returned = await page.evaluate(async (detail) => {
        window.dispatchEvent(new CustomEvent('old-audio', { detail }));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return document.documentElement.dataset.oldAudio;
      }, outcome);
      expect(returned).toBe(outcome);
      expect(await advance.isVisible(), '迟到回调不能解除当前句的播放拦截').toBe(true);
    }
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(advance).toBeVisible();
    await expect(stage).toContainText('还有 ' + (4 - index) + ' 条');
    await expect(speaker).toHaveText(index + 3 + '号');
    await expect(menu).toHaveCount(0);
  }
  const trigger = page.getByRole('button', { name: '菜单（ESC）' });
  await trigger.press('Escape');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(speaker).toHaveText('7号');
  await reachable(line);
  await line.press('Escape');
  await expect(stage).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await checkKeyboardFocus(trigger);
  expect(actions).toEqual([]);
}

// 只替身首次 play 的自动播放限制。无效音频解码、error 的派发均交给浏览器。
export async function recoverInvalidAudio({ page }: { page: Page }) {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      document.documentElement.dataset.playAttempt = 'blocked';
      this.addEventListener(
        'error',
        () => {
          document.documentElement.dataset.playAttempt = 'blocked-error';
        },
        { once: true },
      );
      return Promise.reject(new DOMException('需要点击', 'NotAllowedError'));
    };
  });
  const { stage, actions } = await playBatch(page, 'invalid');
  const marker = page.locator('html');
  await expect(marker).toHaveAttribute('data-play-attempt', 'blocked-error');
  const count = () =>
    page.evaluate(() => (window as Window & { __voiceCount?: number }).__voiceCount);
  await expect.poll(count).toBe(1);
  await expect(stage.locator('.voice-stage__speaker strong')).toHaveText('2号');
  await expect(stage).not.toContainText('开启声音');
  await expect(stage.getByRole('button', { name: /开启声音/ })).toHaveCount(0);
  await stage.getByRole('button', { name: '下一条' }).click();
  await expect(stage.locator('.voice-stage__speaker strong')).toHaveText('3号');
  await expect(stage).toContainText('还有 4 条');
  await expect.poll(count).toBe(2);
  expect(actions).toEqual([]);
}
