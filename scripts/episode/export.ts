/**
 * 本机节目输出。只需要已授权的素材导出副本，不读取用户片库或密钥。
 * 运行 pnpm exec tsx scripts/episode/export.ts [--episode=02] [--preview] [strategy|suspense|original|story] [--character=char-04]
 */
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { ALIAS } from '../../configs/alias';
import { storyOf, type Edit, type Reel } from '../../src/shared/studio';
import { direct } from '../../src/server/studio/director';
import { CHARACTERS } from '../../src/shared/characters';
import { projectFilm, type Film } from '../../src/server/studio/film';
import { projectEdition } from '../../src/server/studio/edition';
import { pilot } from './pilot';
import { episodePaths } from './paths';
import type { render } from './render';

const { dest, check, assets, source, pilot: first } = episodePaths();
const preview = process.argv.includes('--preview');
const draft = preview || process.argv.includes('--draft');
const destination = draft ? check + 'draft' : dest.slice(0, -1);
const privateDir = draft ? destination : check.slice(0, -1);
type Export = Edit | 'original' | 'story';
const views: Export[] = ['suspense', 'strategy'];
if (!first) views.push('original');
if (process.argv.includes('story')) views.push('story');
const wanted = views.filter((v) => process.argv.includes(v));
if (!first) {
  const progress = JSON.parse(await readFile(check + 'progress.json', 'utf8'));
  assert.equal(progress.status, 'ready', '本集素材尚未就绪');
}
await mkdir(destination, { recursive: true });
await mkdir(destination + '/subtitles', { recursive: true });
await mkdir(privateDir, { recursive: true });
const film: Film = JSON.parse(await readFile(source + 'film.json', 'utf8'));
const audience = projectFilm(film, 'audience', 'game');
const plan = first ? pilot(audience) : undefined;
const lead = (plan ?? direct(audience)).faces[0];
const selected = process.argv.find((a) => a.startsWith('--character='))?.split('=')[1];
const actor = audience.cast.find((a) => (selected ? a.character === selected : a.seat === lead));
if (!actor) throw Error('未找到单人故事主角');
const hero = actor.character;
const result = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  resolve: { alias: ALIAS },
  publicDir: false,
  build: {
    target: 'es2022',
    lib: { entry: 'scripts/episode/render.ts', name: 'HowlEpisode', formats: ['iife'] },
    write: false,
  },
});
const script = (Array.isArray(result) ? result : [result])
  .flatMap((r) => ('output' in r ? r.output : []))
  .find((f) => f.type === 'chunk');
if (script?.type !== 'chunk') throw Error('没有生成本地放映器');

async function report(view: Export, game: Reel, review: Reel, ends: number[]) {
  const list = [...game.scenes, ...review.scenes];
  assert.equal(list.length, ends.length);
  const rows = list.map((scene, i) => {
    const start = ends[i - 1] ?? 0;
    const end = ends[i] ?? 0;
    const actor = game.cast.find((a) => a.seat === scene.seat);
    const source = film.shots.findIndex(
      (s) =>
        s.scene.marker === scene.marker ||
        ((scene.cut?.kind === 'excerpt' || scene.cut?.kind === 'teaser') &&
          s.scene.audio === scene.audio),
    );
    assert(end > start);
    if (actor) assert(scene.audio, '发现漏播 · 第 ' + (i + 1) + ' 幕');
    return {
      i,
      start: +start.toFixed(3),
      end: +end.toFixed(3),
      title: scene.title,
      actor: actor ? CHARACTERS[actor.character].name : undefined,
      day: scene.day,
      night: scene.night,
      part: i < game.scenes.length ? 'game' : 'review',
      kind: scene.kind,
      edit: scene.cut?.kind,
      text: scene.text,
      voice: !!scene.audio,
      original: source < 0 ? null : source + 1,
    };
  });
  await writeFile(privateDir + '/' + view + '.json', JSON.stringify(rows, null, 2) + '\n');
  console.log(
    view,
    rows.length + ' 幕',
    rows.filter((r) => r.voice).length + ' 句',
    rows.at(-1)?.end + ' 秒',
  );
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const view of wanted.length ? wanted : views) {
    const point = view === 'original' ? 'all' : view === 'story' ? storyOf(hero) : view;
    const cut = (part: 'game' | 'review') => {
      if (!plan || view === 'original' || view === 'story') return projectFilm(film, point, part);
      const source = view === 'suspense' ? 'audience' : 'all';
      return projectEdition(
        film,
        view,
        projectFilm(film, source, 'game'),
        part === 'review' ? projectFilm(film, source, part) : undefined,
        plan,
      );
    };
    const game = cut('game'),
      review = cut('review');
    assert.equal(review.scenes[0]?.kind, 'reveal');
    assert.equal(
      review.scenes.filter((s) => s.kind === 'question').length,
      view === 'original' ? 9 : 4,
    );
    if (view === 'story') {
      const personal = projectFilm(film, hero, 'game');
      assert.deepEqual(game.cast, personal.cast);
      for (const s of game.scenes)
        if (s.audio) assert(personal.scenes.some((p) => p.audio === s.audio));
      assert.equal(review.cast.filter((a) => a.model).length, 1);
      console.log('单人故事', CHARACTERS[hero].name);
    }
    if (view === 'suspense' || (first && view !== 'story'))
      assert.equal(
        game.scenes.filter((s) => s.kind === 'thought').length,
        view === 'strategy' ? 8 : 0,
      );
    for (const s of [...game.scenes, ...review.scenes])
      if (s.seat) assert(s.audio, '有待处理的字幕镜头，未开始渲染');
    const allowed = new Map<string, string>();
    for (const [part, reel] of [
      ['game', game],
      ['review', review],
    ] as const) {
      for (const s of reel.scenes) {
        if (view === 'suspense' && part === 'game') {
          assert(!reel.cast.some((a) => a.role));
          if (s.audio) assert(audience.scenes.some((a) => a.audio === s.audio));
          assert(!s.night || s.kind === 'opening' || s.title === '入夜' || s.cut);
        }
        if (!s.audio) continue;
        const clip = resolve(assets, 'sound', s.audio + '.mp3');
        assert(existsSync(clip));
        allowed.set('/' + part + '/' + s.audio, clip);
      }
    }
    const page = await browser.newPage();
    page.on('console', (msg) => console.log(msg.text().slice(0, 130)));
    page.on('pageerror', (err) => console.log(err.message));
    // 浏览器仅可请求当前版本的资源。没有监听端口、网络请求或对外可读的素材目录。
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (url.origin !== 'http://127.0.0.1') return route.abort();
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8">',
        });
      const clip = allowed.get(path);
      if (clip) return route.fulfill({ path: clip, contentType: 'audio/mpeg' });
      if (/^\/(characters|observatory|music)\/[\w-]+\.(webp|mp3|svg)$/.test(path))
        return route.fulfill({ path: resolve('public' + path) });
      return route.abort();
    });
    await page.goto('http://127.0.0.1/');
    await page.addScriptTag({ content: script.code });
    const download = preview ? undefined : page.waitForEvent('download', { timeout: 0 });
    void download?.catch(() => {});
    const data = await page.evaluate(
      ({ view, game, review, preview }) =>
        (globalThis as unknown as { HowlEpisode: { render: typeof render } }).HowlEpisode.render(
          view,
          game,
          review,
          preview,
        ),
      { view: point, game, review, preview } as const,
    );
    if (data.frames)
      for (const [n, frame] of Object.entries(data.frames))
        await writeFile(privateDir + '/' + view + '-' + n + '.jpg', Buffer.from(frame, 'base64'));
    await writeFile(destination + '/' + view + '.jpg', Buffer.from(data.poster, 'base64'));
    if (download) await (await download).saveAs(destination + '/' + view + '.mp4');
    await report(view, game, review, data.ends);
    await page.close();
  }
} finally {
  await browser.close();
}
