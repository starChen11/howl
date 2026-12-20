import { expect, test } from '@playwright/test';

import { startFromHome } from './helpers';

/** 50ms 静音 WAV 夹具（8 kHz / mono / PCM16）：不依赖任何本地模型或声线样本。 */
function silentWav(): Buffer {
  const sampleRate = 8000;
  const frames = 400;
  const dataBytes = frames * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

const WAV = silentWav();

/**
 * RFC-027 AC8：用拦截出来的 fake TTS 走「发言 → 合成 → <audio> 播放 → 下一条」。
 * 不改服务端环境；只在浏览器侧把 GET 的 voiceTts 打开并返回 WAV。
 */
test('fake TTS 全链：voiceTts → synthesize → 播放 → 下一条', async ({ page }) => {
  test.setTimeout(120_000);
  const seqs: number[] = [];
  await page.route('**/api/games/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && /^\/api\/games\/[^/]+$/.test(url.pathname)) {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, voiceTts: true } });
      return;
    }
    await route.continue();
  });
  await page.route('**/api/games/*/voice/synthesize', async (route) => {
    seqs.push(Number(JSON.parse(route.request().postData() ?? '{}').seq));
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: WAV });
  });

  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => seqs.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const before = await stage.innerText();

  const unlock = page.getByRole('button', { name: '点击开启声音' });
  await page.waitForTimeout(1_000);
  if (await unlock.isVisible().catch(() => false)) await unlock.click();
  // 预取也会让 seqs 长度变 2；必须断言实际台词随 audio.ended 推进到下一条。
  await expect.poll(() => stage.innerText(), { timeout: 15_000 }).not.toBe(before);
  expect(new Set(seqs).size).toBe(seqs.length);
});
