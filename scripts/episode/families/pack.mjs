// 离线装片，不加载环境文件。浏览器只收投影后的镜头、选定录音及素材白名单。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { ALIAS } from '../../../configs/alias.ts';
import { sources } from './portraits.mjs';
import { writeScreen } from './screen.mjs';
import { montage } from './edit.mjs';
import { pilot } from './game.mjs';
import { casting, dest, vault } from './casting.mjs';
import { readGrokB } from './grok-final.mjs';

const take = await pilot();
const voices = casting(take);
const { cast, scenes } = take;
const files = new Map();
for (const path of cast.flatMap(sources)) files.set(path, dest + path);
for (const phase of ['day', 'night']) {
  const path = '/observatory/' + phase + '.webp';
  files.set(path, 'public' + path);
}
for (const cue of ['day', 'night', 'review'])
  files.set('/music/' + cue + '.mp3', 'public/music/' + cue + '.mp3');
const dry = process.argv.includes('--voice');
const entry = dry
  ? 'scripts/voice-audition/families/encode.mjs'
  : 'scripts/episode/families/encode.mjs';
const result = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  publicDir: false,
  resolve: { alias: ALIAS },
  build: { target: 'es2022', lib: { entry, name: 'Pilot', formats: ['iife'] }, write: false },
});
const script = [result]
  .flat()
  .flatMap((r) => r.output ?? [])
  .find((f) => f.type === 'chunk');
if (!script) throw Error('无法打包离线渲染器');
await mkdir(dest + '/audio', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1';
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8">',
      });
    const path = files.get(url.pathname);
    return path ? route.fulfill({ path }) : route.abort();
  });
  await page.goto(origin + '/');
  await page.addScriptTag({ content: script.code });
  const natural = process.argv.includes('--grok-natural');
  const focus = process.argv.includes('--grok-focus');
  if (focus || process.argv.includes('--grok-timbre')) {
    const { packTimbre } = await import('./pack-timbre.mjs');
    await packTimbre(page, files, take, focus);
  } else if (natural || process.argv.includes('--grok')) {
    const { packGrok } = await import('./pack-grok.mjs');
    await packGrok(page, files, take, natural);
  } else await pack(page);
} finally {
  await browser.close();
}

async function audioFor(page, { id, path, tuning, master }) {
  if (master) return readGrokB(master);
  const { audio: mp3 } = JSON.parse(await readFile(path, 'utf8'));
  const base64 = await page.evaluate((opts) => globalThis.Pilot.audition(opts), {
    id,
    mp3,
    tuning,
  });
  return Buffer.from(base64, 'base64');
}

async function pack(page) {
  const report = [];
  for (const voice of voices) {
    const { id, name, seat, request } = voice;
    const wave = await audioFor(page, voice);
    const clip = '/audio/' + id + '.wav';
    await writeFile(dest + clip, wave);
    files.set(clip, dest + clip);
    const scene = scenes.find((s) => s.seat === seat && s.text === request.text);
    scene.clip = clip;
    report.push({
      id,
      name,
      seat,
      text: scene.text,
      title: scene.title,
      duration: (wave.length - 44) / 48000,
    });
  }
  await writeFile(vault + '/readings.json', JSON.stringify(report, null, 2));
  console.log(
    '就绪',
    report.length,
    '句，净时长',
    Math.round(report.reduce((t, d) => t + d.duration, 0)),
    '秒',
  );
  if (!dry) {
    const shots = montage(scenes);
    const material = { cast, shots };
    const list = shots
      .map((s, i) => [i, s.title, s.seat, s.text?.slice(0, 11)].join(' '))
      .join('\n');
    await writeFile(vault + '/cuts.txt', list);
    if (process.argv.includes('--proof')) {
      // 同一组镜头同时出总览与原尺寸剧照，便于核对每席表情和双人构图。
      const which = [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 27, 28, 29, 30, 31, 32,
        33, 34, 35, 37, 39, 48, 49, 51, 59, 61, 63, 69, 70, 71, 72, 73, 76, 78, 80, 82, 89, 90, 91,
      ];
      const { sheet, stills } = await page.evaluate(
        ([data, ix]) => globalThis.Pilot.proof(data, ix),
        [material, which],
      );
      await writeFile(vault + '/proof.jpg', Buffer.from(sheet, 'base64'));
      for (const [i, image] of Object.entries(stills))
        await writeFile(vault + '/shot-' + i + '.jpg', Buffer.from(image, 'base64'));
    } else {
      const [file, result] = await Promise.all([
        page.waitForEvent('download', { timeout: 600000 }),
        page.evaluate((data) => globalThis.Pilot.encode(data), material),
      ]);
      await file.saveAs(dest + '/half-vote.mp4');
      await writeFile(dest + '/cover.jpg', Buffer.from(result.poster, 'base64'));
      await writeFile(dest + '/half-vote.srt', result.srt);
      await writeFile(vault + '/timeline.json', JSON.stringify(result.rows, null, 2));
      await writeScreen(result.rows);
      console.log(shots.length, '镜头', result.rows.at(-1).end, '秒');
    }
  }
}
