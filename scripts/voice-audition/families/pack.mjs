// 从仓库根执行 node --import tsx scripts/voice-audition/families/pack.mjs。
// 全程读取白名单内的本地素材。此入口不加载密钥、不调用配音、不运行对局。
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { ALIAS } from '../../../configs/alias.ts';
import { dir, sources, main, twins, reserve } from './cast.mjs';
import { scenes, takes } from './readings.mjs';
import { checkReferences, makeAlbum, attribution, creditLine } from './album.mjs';
import { listen, portrait } from './listen.mjs';
import { chosen, second } from './take-two.mjs';
import { prepareComparison, writeComparison } from './compare.mjs';
import { selected, third } from './third.mjs';
import { prepareReference, writeReference } from './reference.mjs';
import { initialChoices, finalDir, initialTakes, prepareFinal } from './final.mjs';

const editions = {
  '--compare': {
    dest: second,
    recordings: chosen,
    title: '第二轮选角',
    label: '同句 A/B 试听',
    listenPage: 'index.html',
    screen: 'film.html',
    prepare: prepareComparison,
    write: writeComparison,
  },
  '--reference': {
    dest: third,
    recordings: selected,
    title: '第三轮选角',
    label: '逐句选声',
    listenPage: 'index.html',
    screen: 'film.html',
    prepare: prepareReference,
    write: writeReference,
  },
  '--final': {
    dest: finalDir,
    recordings: initialTakes,
    title: '初选短片存档',
    label: '当前定选干声',
    listenPage: 'listen.html',
    screen: 'index.html',
    prepare: prepareFinal,
  },
};
const rounds = Object.keys(editions).filter((flag) => process.argv.includes(flag));
if (rounds.length > 1) throw Error('每次只能指定一轮试镜');
const edition = editions[rounds[0]] ?? {
  dest: dir,
  recordings: takes,
  title: '内部选角',
  label: '无配乐逐句试听',
  listenPage: 'listen.html',
  screen: 'index.html',
};
const { dest, recordings } = edition;
const prepared = !!edition.prepare;
const prefix = prepared ? '../' : '';
if (prepared) await checkReferences();
else {
  await listen();
  await makeAlbum();
}
const result = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  publicDir: false,
  resolve: { alias: ALIAS },
  build: {
    target: 'es2022',
    lib: {
      entry: 'scripts/voice-audition/families/encode.mjs',
      name: 'HowlVoices',
      formats: ['iife'],
    },
    write: false,
  },
});
const script = [result]
  .flat()
  .flatMap((r) => r.output ?? [])
  .find((f) => f.type === 'chunk');
if (!script) throw Error('无法组装离线试映页');

const files = new Map();
for (const f of Object.keys(sources)) files.set('/reference/' + f, dir + '/reference/' + f);
if (!prepared)
  for (const t of takes) files.set('/audio/' + t.id + '.mp3', dir + '/audio/' + t.id + '.mp3');
for (const track of ['day', 'review'])
  files.set('/music/' + track + '.mp3', 'public/music/' + track + '.mp3');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const reels = [];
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
  await edition.prepare?.(page, files);
  for (const { id, title, subtitle } of scenes) {
    const lines = recordings
      .filter((t) => t.scene === id)
      .map(({ id, key, name, text, rows }) => ({ id, key, name, text, rows }));
    if (!lines.length) continue;
    const [download, { poster, rows, srt }] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      page.evaluate((opts) => globalThis.HowlVoices.render(opts), {
        id,
        title,
        subtitle,
        lines,
        prepared,
      }),
    ]);
    await download.saveAs(dest + '/' + id + '.mp4');
    await writeFile(dest + '/' + id + '.jpg', Buffer.from(poster, 'base64'));
    await writeFile(dest + '/' + id + '.srt', srt);
    reels.push({ id, title, subtitle, rows });
    console.log(id, rows.length + ' 句', rows.at(-1).end + ' 秒');
  }
} finally {
  await browser.close();
}
const clock = (n) => new Date(1000 * n).toISOString().slice(14, 19);
const labels = { table: '九人对话', sisters: 'GPT 双型号', reserve: 'MiniMax 备选' };
const groups = { table: main, sisters: twins, reserve };
const tabs = reels
  .map(
    ({ id, title, rows }) =>
      `<button data-film="${id}">${labels[id]}　${title}<time>${clock(Math.round(rows.at(-1).end))}</time></button>`,
  )
  .join('');
const cast = reels
  .map(({ id, rows }) => {
    const group = groups[id];
    const buttons = group
      .map((a) => {
        const cues = rows.filter((t) => t.key === a.key);
        const badge = dest === finalDir ? initialChoices[a.key] : cues.length + ' 句';
        return `<button data-key="${a.key}" style="--brand:${a.color}" title="${a.temper}">${portrait(a, prefix)}<b>${a.name}</b><time>${badge}</time></button>`;
      })
      .join('');
    return `<div class="cast ${group.length < 3 ? 'solo' : ''}" style="--total:${group.length}" hidden id="${id}"><small>${dest === finalDir ? '初选版本 · 点头像试听' : '点头像跳到她的下一句'}</small>${buttons}</div>`;
  })
  .join('');
const source = await readFile(new URL('./screen.html', import.meta.url), 'utf8');
const html = source
  .replaceAll('__LISTEN__', edition.listenPage)
  .replace('__ALBUM__', prefix + 'album.html')
  .replace('__AUDIO__', edition.label)
  .replace('__EDITION__', edition.title)
  .replace(
    '<!--current-->',
    dest === finalDir
      ? '<a href="../../productions/half-vote/index.html">Grok 复选 B · 看整局 ↗</a>'
      : '',
  )
  .replace('__DRY_LABEL__', dest === finalDir ? '听当前定选' : '单听当前声线')
  .replace('__CHAIN__', prepared ? '连播两段' : '连播三段')
  .replace('<!--tabs-->', tabs)
  .replace('<!--cast-->', cast)
  .replace('<!--credits-->', creditLine + attribution)
  .replace('__TIMELINE__', () => JSON.stringify(reels).replaceAll('<', '\\u003c'));
await writeFile(dest + '/' + edition.screen, html);
await edition.write?.();
