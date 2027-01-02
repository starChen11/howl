/**
 * 本机节目输出。只需要已授权的素材导出副本，不读取用户片库或密钥。
 * 运行 pnpm exec tsx scripts/episode/export.ts [--episode=02] [--preview|--opening|--awards] [strategy|suspense|original|story] [--character=char-04]
 */
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { ALIAS } from '../../configs/alias';
import { isIntro, storyOf, type Edit, type Reel } from '../../src/shared/studio';
import { direct, directStory } from '../../src/server/studio/director';
import { studioName } from '../../src/shared/studio-families';
import { submissionDescription } from '../../src/shared/studio-description';
import { familyArtPath } from '../../src/server/studio/family-art';
import { projectFilm, type Film } from '../../src/server/studio/film';
import { projectEdition } from '../../src/server/studio/edition';
import { pilot } from './pilot';
import { prepareAfterword } from './afterword';
import type { Segment } from '../../src/client/studio/media';
import { episodePaths } from './paths';
import { packEdition, packReview } from './pack';
import {
  chineseVoiceSheet,
  editedFilm,
  trimDaylight,
  applyEdits,
  daylight,
  editorSheet,
  EditListSchema,
} from './editor';
import type { audition, render, MandarinTake } from './render';
import {
  applyAddresses,
  checkLogic,
  logicSheet,
  reviewTemplate,
  checkedTakes,
} from './logic-review';

const { dest, check, assets, filmPath, pilot: first } = episodePaths();
const preview = process.argv.includes('--preview');
const opening = process.argv.includes('--opening');
const awards = process.argv.includes('--awards');
assert(!opening || !awards, '片头和颁奖需要分别预览');
const sheetLogic = process.argv.includes('--logic-sheet');
const checkOnly = process.argv.includes('--check-logic');
const inspect = sheetLogic || checkOnly;
const mandarin = process.argv.includes('--mandarin');
const afterwordOnly = process.argv.includes('--afterword-only');
const descriptionOnly = process.argv.includes('--description-only');
const withAfterword = afterwordOnly || process.argv.includes('--afterword');
const cutName = process.argv.find((a) => a.startsWith('--cut='))?.slice(6);
if (
  cutName !== undefined &&
  (!/^[a-z][a-z0-9-]{0,47}$/.test(cutName) ||
    ['draft', 'editor', 'opening', 'preview', 'awards', 'sound', 'voiced', 'address'].includes(
      cutName,
    ))
)
  throw Error('请用独立的英文剪辑名');
if (
  (inspect || mandarin || cutName) &&
  (preview ||
    opening ||
    awards ||
    process.argv.some((a) => a.startsWith('--listen=') || a === '--questions' || a === '--sheet'))
)
  throw Error('按整片审查独立剪辑，预览与选片请分开运行');
if (sheetLogic && (checkOnly || mandarin)) throw Error('生成审片单请与核对和配音导出分开运行');
const draft =
  !!cutName || inspect || preview || opening || awards || process.argv.includes('--draft');
const pack = process.argv.includes('pack');
const baseDir = cutName
  ? check + cutName + (pack ? '/wolf-view' : '') + (mandarin ? '' : '/subtitles')
  : preview
    ? check + 'preview'
    : awards
      ? check + 'awards'
      : opening
        ? check + 'opening'
        : draft
          ? check + 'draft'
          : dest.slice(0, -1);
const destination = withAfterword ? baseDir + '/afterword' : baseDir;
const privateDir = draft ? destination : check.slice(0, -1);
type Export = Edit | 'original' | 'story' | 'pack';
const views: Export[] = ['suspense', 'strategy', 'original'];
if (pack) {
  if (!cutName) throw Error('狼队版请指定 --cut，使用相同剪辑的公开内容');
  views.push('pack');
}
if (process.argv.includes('story')) views.push('story');
if (process.argv.includes('roles') || process.argv.includes('--roles'))
  throw new Error('已取消隐藏模型的视角。请用 original 看完整全知版。');
const wanted = views.filter((v) => process.argv.includes(v));
const fullEpisode = !preview && !opening && !awards && !afterwordOnly;
if (
  descriptionOnly &&
  (!fullEpisode ||
    inspect ||
    wanted.length !== 1 ||
    process.argv.some((a) => a.startsWith('--listen=') || a === '--questions' || a === '--sheet'))
)
  throw Error('请为已有完整影片指定一个视角，单独生成投稿简介');
if ((inspect || cutName || mandarin) && (wanted.length !== 1 || wanted[0] === 'original'))
  throw Error('请指定单一节目剪辑视角，如 suspense');
if (withAfterword && (sheetLogic || !cutName || wanted.length !== 1 || wanted[0] !== 'suspense'))
  throw Error('请先审定悬疑正片，再用 --cut 和 suspense 添加片尾');
if (mandarin && (!cutName || (wanted[0] !== 'suspense' && !pack)))
  throw Error('中文配音请指定 --cut 和 suspense 或 pack');
let demo = false;
let subtitleDraft = false;
if (!first) {
  const progress = JSON.parse(await readFile(check + 'progress.json', 'utf8'));
  const savedGame =
    progress.status === 'review' &&
    existsSync(check + 'recording.json') &&
    !progress.voiced &&
    (opening || process.argv.includes('--sheet')) &&
    !process.argv.includes('--questions');
  assert(progress.status === 'ready' || savedGame, '本集素材尚未就绪');
  demo = progress.demo === true;
  subtitleDraft = draft && progress.voiced === false;
  assert(
    !demo || draft || process.argv.includes('--sheet') || process.argv.includes('--questions'),
    '离线演示仅用于试剪，请使用 --draft',
  );
}
const sourceFilm: Film = JSON.parse(await readFile(filmPath, 'utf8'));
const editor = check + 'editor/' + (cutName ? cutName + '/' : '');
const edits =
  cutName || process.argv.includes('--edit')
    ? EditListSchema.parse(JSON.parse(await readFile(editor + 'edit.json', 'utf8')))
    : undefined;
if (edits?.packStory && (wanted.length !== 1 || wanted[0] !== 'pack'))
  throw Error('狼队专题剪辑只可导出 pack 视角');
const film = edits ? await editedFilm(sourceFilm, edits, editor) : sourceFilm;
if (edits?.subtitles && (!subtitleDraft || film.shots.some((s) => s.scene.audio)))
  throw Error('字幕节选只用于无配音的 --draft 试剪');
if (mandarin && (!subtitleDraft || demo)) throw Error('中文配音要使用已定剪的真实字幕局');
const audience = projectFilm(film, 'audience', 'game');
const description = submissionDescription(audience.cast);
async function writeDescription(view: Export) {
  assert(description, '此片未使用九家定选立绘');
  const target = destination + '/' + view + '-description.txt';
  await writeFile(target, description);
  console.log('投稿简介', target);
}
if (descriptionOnly) {
  const view = wanted[0];
  assert(view && existsSync(destination + '/' + view + '.mp4'), '未找到该版本的完整影片');
  await writeDescription(view);
  process.exit(0);
}
const sheet = process.argv.includes('--sheet');
const questions = process.argv.includes('--questions');
if (sheet || questions) {
  await mkdir(editor, { recursive: true });
  if (audience.cast.every((a) => a.family)) {
    if (sheet)
      await writeFile(
        editor + 'voice-public.zh.json',
        JSON.stringify(chineseVoiceSheet(film, 'game'), null, 2) + '\n',
      );
    if (questions)
      await writeFile(
        editor + 'voice-review.zh.json',
        JSON.stringify(chineseVoiceSheet(film, 'review'), null, 2) + '\n',
      );
  }
  if (sheet)
    await writeFile(editor + 'public.json', JSON.stringify(editorSheet(audience), null, 2) + '\n');
  if (questions) {
    const review = projectFilm(film, 'audience', 'review');
    await writeFile(
      editor + 'speeches.json',
      JSON.stringify(
        review.scenes
          .filter((s) => s.seat)
          .map(({ marker, seat, title, text, audio }) => ({
            marker,
            seat,
            title,
            text,
            voiced: !!audio,
          })),
        null,
        2,
      ) + '\n',
    );
    await writeFile(
      editor + 'review.json',
      JSON.stringify(editorSheet(audience, review), null, 2) + '\n',
    );
  }
  console.log('已生成选片表', editor);
  process.exit(0);
}
if (!inspect) {
  await mkdir(destination, { recursive: true });
  if (!cutName) await mkdir(destination + '/subtitles', { recursive: true });
  await mkdir(privateDir, { recursive: true });
}
const listen = process.argv
  .find((a) => a.startsWith('--listen='))
  ?.slice(9)
  .split(',')
  .map(Number);
const plan = first ? pilot(audience) : undefined;
const lead = (plan ?? direct(audience)).faces[0];
const selected =
  process.argv.find((a) => a.startsWith('--character='))?.split('=')[1] ?? edits?.story?.character;
const actor = audience.cast.find((a) => (selected ? a.character === selected : a.seat === lead));
if (!actor) throw Error('未找到单人故事主角');
const hero = actor.character;
async function renderer() {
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
  return script;
}
const script = inspect ? undefined : await renderer();

async function report(
  view: Export,
  game: Reel,
  review: Reel,
  ends: number[],
  extra: Segment[],
  file: string,
) {
  const main = [...game.scenes, ...review.scenes];
  const list = [...main, ...extra.map((s) => s.scene)];
  const opening = view === 'story' ? edits?.story?.opening : edits?.opening;
  assert.equal(list.length, ends.length);
  const rows = list.map((scene, i) => {
    const start = ends[i - 1] ?? 0;
    const end = ends[i] ?? 0;
    const actor = game.cast.find((a) => a.seat === scene.seat);
    const note = extra[i - main.length]?.afterword;
    const selected = scene.cut?.kind === 'teaser' && opening?.[i];
    const marker = scene.cut?.kind === 'wolfExit' ? scene.cut.source : scene.marker;
    const source = note
      ? -1
      : film.shots.findIndex((s) =>
          selected && 'subtitle' in selected
            ? s.scene.marker === selected.marker &&
              s.scene.seat === scene.seat &&
              s.scene.text.includes(scene.text)
            : s.scene.marker === marker ||
              ((scene.cut?.kind === 'excerpt' || scene.cut?.kind === 'teaser') &&
                s.scene.kind === 'speech' &&
                s.scene.seat === scene.seat &&
                (scene.audio
                  ? s.scene.audio === scene.audio
                  : s.scene.text === scene.text && s.scene.day === scene.day)),
        );
    assert(end > start);
    if (actor && !demo && !subtitleDraft) assert(scene.audio, '发现漏播 · 第 ' + (i + 1) + ' 幕');
    return {
      i,
      start: +start.toFixed(3),
      end: +end.toFixed(3),
      title: scene.title,
      actor: actor ? studioName(actor) : undefined,
      day: scene.day,
      night: scene.night,
      part: note ? 'afterword' : i < game.scenes.length ? 'game' : 'review',
      kind: note ? 'afterword' : scene.kind,
      ...(note ? { chapter: note.chapter } : {}),
      edit: scene.cut?.kind,
      ...(scene.cut?.kind === 'excerpt' ? { from: scene.cut.from, to: scene.cut.to } : {}),
      text: scene.text,
      ...(scene.timeoutCaption ? { timeoutCaption: true } : {}),
      voice: !!scene.audio || (!!scene.seat && mandarin),
      original: source < 0 ? null : source + 1,
    };
  });
  await writeFile(privateDir + '/' + file + '.json', JSON.stringify(rows, null, 2) + '\n');
  console.log(
    view,
    rows.length + ' 幕',
    rows.filter((r) => r.voice).length + ' 句',
    rows.at(-1)?.end + ' 秒',
  );
}

const browser = inspect ? undefined : await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const view of listen ? (['suspense'] as const) : wanted.length ? wanted : views) {
    const point = view === 'original' ? 'all' : view === 'story' ? storyOf(hero) : view;
    const cut = (part: 'game' | 'review') => {
      if (view === 'original' || (!edits && (!plan || view === 'story')))
        return projectFilm(film, point === 'pack' ? 'suspense' : point, part);
      const edit = view === 'pack' ? 'suspense' : view;
      const source = edit === 'story' ? hero : edit === 'suspense' ? 'audience' : 'all';
      const review = part === 'review' ? projectFilm(film, source, part) : undefined;
      const base =
        view === 'story' ? directStory(audience, hero, review) : (plan ?? direct(audience, review));
      const decisions = edits
        ? applyEdits(base, edits, audience, review, view === 'story' ? hero : undefined)
        : base;
      const reel = projectEdition(film, edit, projectFilm(film, source, 'game'), review, decisions);
      return edits && part === 'game' ? trimDaylight(reel, audience, edits) : reel;
    };
    const rawGame = cut('game');
    const rawReview = edits?.packStory ? packReview(cut('review'), edits.packStory) : cut('review');
    const { game: daylightCut, review } =
      edits && view !== 'original'
        ? applyAddresses(rawGame, rawReview, edits)
        : { game: rawGame, review: rawReview };
    const game = view === 'pack' ? packEdition(film, daylightCut, edits?.packStory) : daylightCut;
    assert.equal(review.scenes[0]?.kind, 'reveal');
    if (!opening)
      assert.equal(
        review.scenes.filter((s) => s.kind === 'question').length,
        view === 'original' ? 9 : 4,
      );
    assert(
      [...game.cast, ...review.cast].every((a) => a.model),
      '每个视角都需要公开模型',
    );
    if (view === 'story') {
      const personal = projectFilm(film, hero, 'game');
      assert.deepEqual(game.cast, personal.cast);
      for (const s of game.scenes)
        if (s.audio) assert(personal.scenes.some((p) => p.audio === s.audio));
      assert.equal(game.cast.filter((a) => a.role).length, 1);
      assert.equal(review.cast.filter((a) => a.role).length, 9);
      console.log('单人故事', studioName(actor));
    }
    if (view === 'suspense' || (first && view === 'strategy'))
      assert.equal(
        game.scenes.filter((s) => s.kind === 'thought').length,
        view === 'strategy' ? 8 : 0,
      );
    const approved = new Map<string, Buffer>();
    let takes: (MandarinTake | null)[] | undefined;
    let extra: Segment[] = [];
    if (view !== 'original' && !listen && (inspect || mandarin || withAfterword || !draft)) {
      const proof = logicSheet(audience, game, review, edits, rawReview, view === 'pack');
      const prefix = editor + view;
      if (sheetLogic) {
        await mkdir(editor, { recursive: true });
        if (proof.pack)
          await writeFile(
            prefix + '.night.json',
            JSON.stringify({ revision: proof.revision, ...proof.pack }, null, 2) + '\n',
          );
        await writeFile(
          prefix + '.public.json',
          JSON.stringify({ revision: proof.revision, ...proof.live }, null, 2) + '\n',
        );
        await writeFile(
          prefix + '.post.json',
          JSON.stringify({ revision: proof.revision, post: proof.post }, null, 2) + '\n',
        );
        await writeFile(
          prefix + '.pending.json',
          JSON.stringify(reviewTemplate(proof), null, 2) + '\n',
        );
        console.log('仅供 Agent 分区审片，局内与复盘请分开核对', prefix, proof.revision);
        continue;
      }
      if (!existsSync(prefix + '.decisions.json'))
        throw Error('尚无 Agent 逻辑审片决定，请先 --logic-sheet 并审片。试剪使用 --draft');
      const summary = checkLogic(
        proof,
        JSON.parse(await readFile(prefix + '.decisions.json', 'utf8')),
      );
      console.log('逻辑核对', view, summary);
      const loadTakes = async (
        revision: string,
        sheet: string,
        scenes: Reel['scenes'],
        dir: string,
        offset: number,
      ) => {
        const plan = JSON.parse(await readFile(sheet, 'utf8'));
        return checkedTakes(revision, plan, scenes, async (i) => {
          const wav = await readFile(dir + '/audio/' + i + '.wav');
          approved.set('/dubbing/' + (offset + i) + '.wav', wav);
          return wav;
        });
      };
      if (mandarin) {
        takes = afterwordOnly
          ? []
          : await loadTakes(
              proof.revision,
              prefix + '.zh.json',
              [...game.scenes, ...review.scenes],
              baseDir,
              0,
            );
      }
      if (withAfterword) {
        const root = editor + 'afterword/';
        const script = JSON.parse(await readFile(root + 'script.json', 'utf8'));
        const note = prepareAfterword(script, proof.revision, game, review);
        extra = note.segments;
        console.log('片尾后记', extra.length, '段', note.revision);
        if (takes) {
          const voice = await loadTakes(
            note.revision,
            root + 'voices.json',
            extra.map((s) => s.scene),
            destination,
            takes.length,
          );
          takes.push(...voice);
        }
      }
      if (mandarin) console.log('已核对中文录音', approved.size, '处');
      if (checkOnly) continue;
    }
    if (!browser || !script) throw Error('审片未完成');
    if (afterwordOnly) {
      game.scenes = [];
      review.scenes = [];
    } else if (listen) {
      const pool = daylight(audience);
      game.scenes = listen.map((i) => {
        const s = pool[i - 1];
        assert(s?.audio, '请使用选片表里有原声的 line 序号');
        return s;
      });
      review.scenes = [];
    } else if (opening) {
      const start = game.scenes.findIndex((s) => !isIntro(s));
      assert(start > 0, '没有可预览的片头');
      game.scenes = game.scenes.slice(0, start + 1);
      review.scenes = [];
    }
    if (awards) {
      const start = review.scenes.findIndex((s) => s.kind === 'mvp');
      assert(start > 0, '本集没有录制 MVP');
      game.scenes = [];
      review.scenes = review.scenes
        .slice(start)
        .filter((s) => s.kind === 'mvp' || s.kind === 'acceptance');
      assert(review.scenes.length > 1, '缺少获奖感言');
    }
    for (const s of [...game.scenes, ...review.scenes]) {
      if (s.seat && !demo && !subtitleDraft) assert(s.audio, '有待处理的字幕镜头，未开始渲染');
    }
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
      if (path.startsWith('/api/studio/art/')) {
        const file = familyArtPath(path.slice('/api/studio/art/'.length));
        return file ? route.fulfill({ path: file, contentType: 'image/png' }) : route.abort();
      }
      const master = approved.get(path);
      if (master) return route.fulfill({ body: master, contentType: 'audio/wav' });
      const clip = allowed.get(path);
      if (clip) return route.fulfill({ path: clip, contentType: 'audio/mpeg' });
      if (/^\/(characters|observatory|music)\/[\w-]+\.(webp|mp3|svg)$/.test(path))
        return route.fulfill({ path: resolve('public' + path) });
      return route.abort();
    });
    await page.goto('http://127.0.0.1/');
    await page.addScriptTag({ content: script.code });
    if (listen) {
      await mkdir(editor, { recursive: true });
      const wav = await page.evaluate(
        (lines) =>
          (
            globalThis as unknown as { HowlEpisode: { audition: typeof audition } }
          ).HowlEpisode.audition(lines),
        game,
      );
      for (const [i, voice] of wav.entries()) {
        const path = editor + 'line-' + listen[i] + '.wav';
        await writeFile(path, Buffer.from(voice, 'base64'));
        console.log(path);
      }
      await page.close();
      break;
    }
    const download = preview ? undefined : page.waitForEvent('download', { timeout: 0 });
    void download?.catch(() => {});
    const charactersPerSecond =
      view === 'original' ? 6 : (edits?.subtitles?.charactersPerSecond ?? 6);
    const data = await page.evaluate(
      ({ view, game, review, preview, charactersPerSecond, takes, extra }) =>
        (globalThis as unknown as { HowlEpisode: { render: typeof render } }).HowlEpisode.render(
          view,
          game,
          review,
          preview,
          charactersPerSecond,
          takes,
          extra,
        ),
      { view: point, game, review, preview, charactersPerSecond, takes, extra } as const,
    );
    if (data.frames)
      for (const [n, frame] of Object.entries(data.frames))
        await writeFile(privateDir + '/' + view + '-' + n + '.jpg', Buffer.from(frame, 'base64'));
    const file = afterwordOnly ? 'afterword' : view;
    const output = destination + '/' + file;
    await writeFile(output + '.jpg', Buffer.from(data.poster, 'base64'));
    if (download) await (await download).saveAs(output + '.mp4');
    if ((takes || withAfterword || subtitleDraft) && data.srt && data.chapters) {
      await writeFile(output + '.srt', data.srt);
      await writeFile(output + '-chapters.txt', data.chapters);
    }
    await report(view, game, review, data.ends, extra, file);
    if (fullEpisode && description) await writeDescription(view);
    await page.close();
  }
} finally {
  await browser?.close();
}
