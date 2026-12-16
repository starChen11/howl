import { expect, test } from '@playwright/test';

import { startFromHome } from './helpers';

function wav(): Buffer {
  const sampleRate = 8_000;
  const samples = 1_600;
  const out = Buffer.alloc(44 + samples * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVE', 8);
  out.write('fmt ', 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(samples * 2, 40);
  return out;
}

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
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: wav() });
  });

  await page.goto('/?home=1&seed=13');
  await startFromHome(page);
  await expect(page.getByRole('dialog', { name: '当前发言' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => seqs.length, { timeout: 15_000 }).toBeGreaterThan(0);

  const unlock = page.getByRole('button', { name: '点击开启声音' });
  if (await unlock.isVisible().catch(() => false)) await unlock.click();
  await expect.poll(() => seqs.length, { timeout: 15_000 }).toBeGreaterThan(1);
  expect(seqs[0]).toBeGreaterThan(0);
  expect(new Set(seqs).size).toBe(seqs.length);
});
