import { expect, test } from '@playwright/test';

import type { GameViewResponse } from '../../src/client/api';
import { startFromHome } from './helpers';

const SAMPLE_RATE = 8000;

/** 50ms 静音 WAV 加上每个序号 1ms 的帧数差，重复使用同一段声音可通过时长识别。 */
function silentWav(seq: number): Buffer {
  const frames = (50 + seq) * (SAMPLE_RATE / 1000);
  const dataBytes = frames * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

interface Line {
  seat: number;
  text: string;
}

interface Playback extends Line {
  event: string;
  seq: number;
}

interface Release {
  status: 'played' | 'ready';
  endedSeq: number | null;
  ok?: boolean;
}

interface Trace {
  events: Playback[];
  lastPlaying: number;
  releases: Release[];
}

/**
 * RFC-027 AC8：用拦截出来的 fake TTS 走「发言 → 合成 → <audio> 播放 → 下一条」。
 * 不改服务端环境；只在浏览器侧把 GET 的 voiceTts 打开并返回 WAV。
 */
test('fake TTS 全链：voiceTts → synthesize → 播放 → 下一条', async ({ page }) => {
  test.setTimeout(120_000);
  // Audio 不挂在 DOM 上。保留原生 play 和结束回调，在页面内记录短暂的真实播放事件。
  await page.addInitScript(() => {
    const trace: Trace = { events: [], lastPlaying: 0, releases: [] };
    Object.defineProperty(window, '__howlPlayback', { value: trace });
    // 在发送前记录播放进度。网络返回时最后一句可能已经播完，无法判断是否提前放行。
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (
        init?.method === 'POST' &&
        typeof init.body === 'string' &&
        /\/(voice|turn)$/.test(String(input))
      ) {
        const { status, seq } = JSON.parse(init.body);
        if (status === 'playing') trace.lastPlaying = seq;
        // 忽略开局时空队列的 played / ready，保留本批每次上报，避免晚到的正确上报掩盖提前放行。
        if (trace.lastPlaying > 0 && (status === 'played' || status === 'ready')) {
          const last = trace.events.at(-1);
          const release: Release = { status, endedSeq: last?.event === 'ended' ? last.seq : null };
          trace.releases.push(release);
          return send(input, init).then((response) => {
            release.ok = response.ok;
            return response;
          });
        }
      }
      return send(input, init);
    };
    const watched = new WeakSet<HTMLAudioElement>();
    const play = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      if (this.src.startsWith('blob:') && !watched.has(this)) {
        watched.add(this);
        const record = (event: Event) => {
          if (!event.isTrusted) return;
          const stage = document.querySelector('[role="region"][aria-label="当前发言"]');
          const speaker = stage?.querySelector('.voice-stage__speaker strong');
          const text = stage?.querySelector<HTMLElement>('.voice-stage__text');
          trace.events.push({
            event: event.type,
            seq: Math.round(this.duration * 1000) - 50,
            seat: Number.parseInt(speaker?.textContent ?? '', 10),
            text: text?.checkVisibility() ? (text.firstChild?.textContent ?? '') : '',
          });
        };
        this.addEventListener('playing', record, { capture: true });
        this.addEventListener('ended', record, { capture: true });
      }
      return play.call(this);
    };
  });
  // 这个种子首夜有两位狼队友发言。按玩家可见的事件确定内容与顺序，不能用预取到达顺序。
  const lines = new Map<number, Line>();
  const seqs: number[] = [];
  await page.route('**/api/games/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && /^\/api\/games\/[^/]+$/.test(url.pathname)) {
      const response = await route.fetch();
      const json = (await response.json()) as GameViewResponse;
      for (const event of json.view.privateEvents) {
        if (event.type !== 'WOLF_CHAT_POSTED') continue;
        const { seat, text } = event.payload as Line;
        if (seat !== json.view.self.seat) lines.set(event.seq, { seat, text });
      }
      await route.fulfill({ response, json: { ...json, voiceTts: true } });
      return;
    }
    await route.continue();
  });
  await page.route('**/api/games/*/voice/synthesize', async (route) => {
    const { seq } = route.request().postDataJSON() as { seq: number };
    seqs.push(seq);
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav(seq) });
  });

  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
  const unlock = page.getByRole('button', { name: '点击开启声音', exact: true });
  const playback = () =>
    page.evaluate(() => {
      const observed: Window & { readonly __howlPlayback?: Trace } = window;
      if (!observed.__howlPlayback) throw new Error('未注册浏览器播放事件监听');
      return observed.__howlPlayback;
    });
  await expect
    .poll(
      async () => {
        if (await unlock.isVisible()) await unlock.click();
        const { lastPlaying, releases } = await playback();
        return (
          lines.size >= 2 &&
          lastPlaying === Math.max(...lines.keys()) &&
          releases.some(({ status }) => status === 'played') &&
          releases.some(({ status }) => status === 'ready') &&
          releases.every(({ ok }) => ok !== undefined)
        );
      },
      { timeout: 30_000, intervals: [16, 32, 50, 100] },
    )
    .toBe(true);
  const { releases, events } = await playback();
  const ordered = [...lines.keys()].sort((a, b) => a - b);
  for (const release of releases) {
    expect(release).toMatchObject({ endedSeq: ordered.at(-1), ok: true });
  }
  expect([...seqs].sort((a, b) => a - b)).toEqual(ordered);
  const expected = ordered.flatMap((seq) =>
    ['playing', 'ended'].map((event) => ({ event, seq, ...lines.get(seq) })),
  );
  expect(events).toEqual(expected);
  // 末句播放和放行都已核实。关页前让已开始的轮询读完，保留路由中的真实错误。
  await page.unrouteAll({ behavior: 'wait' });
});
