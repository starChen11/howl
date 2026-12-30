/** 组装可离线拷贝的三版对照页。--stories 加入独立单人故事，保持三版盲看分组不变。 */
import { copyFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { CHARACTERS } from '../../src/shared/characters';
import { timedText } from '../../src/shared/studio-subtitles';
import { episodePaths } from './paths';
import type { Film } from '../../src/server/studio/film';

const series = process.argv
  .find((a) => a.startsWith('--series='))
  ?.slice('--series='.length)
  .split(',');
const episodes = series ?? [episodePaths().number];
assert(new Set(episodes).size === episodes.length);
for (const n of episodes) episodePaths(n);
const folder = dirname(fileURLToPath(import.meta.url));
async function prepare(number: string, previous?: string, next?: string) {
  const { pilot, source, dest, check } = episodePaths(number);
  let runtime = 0,
    hook = '';
  let portrait = '';
  const version = {
    suspense: {
      code: 'C',
      name: '悬疑推理',
      info: '只看公开发言和模型。结算才揭晓身份，随后回放关键时刻。',
    },
    strategy: {
      code: 'B',
      name: '全知博弈',
      info: '从开局看见身份与模型。跟进夜间行动，听见关键抉择前的心声。',
    },
    original: { code: 'A', name: '全知原版', info: '原始全知视角，保留完整发言、九组问答和票选。' },
    ...(process.argv.includes('--stories')
      ? {
          story: {
            code: 'D',
            name: '单人故事',
            info: '本集主角的亲历视角，只显示她的型号和底牌。结算后揭晓全桌身份。',
          },
        }
      : {}),
  };
  type Row = {
    start: number;
    end: number;
    title: string;
    part: string;
    actor?: string;
    day: number;
    kind: string;
    text: string;
    voice: boolean;
    original: number | null;
    edit?: string;
  };
  async function pilotRows() {
    const film: Film = JSON.parse(await readFile(source + 'film.json', 'utf8'));
    const base: { timeline: { at: number; duration: number; marker: string }[] } = JSON.parse(
      await readFile(source + 'validation-all.json', 'utf8'),
    );
    return base.timeline.map(({ at, duration, marker }) => {
      const index = film.shots.findIndex((s) => s.scene.marker === marker);
      const shot = film.shots[index];
      assert(shot);
      const { scene: s } = shot;
      const actor = film.cast.find((a) => a.seat === s.seat);
      return {
        start: at,
        end: at + duration,
        original: index + 1,
        title: s.title,
        kind: s.kind,
        text: s.text,
        day: s.day,
        ...(actor ? { actor: CHARACTERS[actor.character].name } : {}),
        voice: !!s.audio,
        part: shot.audience === 'review' ? 'review' : 'game',
      };
    });
  }
  const nameToKey = new Map<string, number>();
  function syncKey(r: Row) {
    if (r.edit && !['replay', 'detail', 'shot'].includes(r.edit))
      return r.edit + (r.edit === 'excerpt' ? r.actor : '');
    const id = String(r.original);
    if (!nameToKey.has(id)) nameToKey.set(id, nameToKey.size);
    return nameToKey.get(id);
  }
  const data: Record<string, unknown> = {};
  await mkdir(dest + 'subtitles', { recursive: true });
  let title = '';
  if (pilot) {
    await copyFile(pilot + 'Howl-all.mp4', dest + 'original.mp4');
    await copyFile(source + 'poster.jpg', dest + 'original.jpg');
  }
  for (const [id, v] of Object.entries(version)) {
    const list: Row[] =
      pilot && id === 'original'
        ? await pilotRows()
        : JSON.parse(await readFile(check + id + '.json', 'utf8'));
    if (id === 'suspense') title = list.find((r) => r.edit === 'title')?.title ?? '月夜九人局';
    if (id === 'story') {
      portrait = list.find((r) => r.edit === 'title')?.title.replace(/的这一局$/u, '') ?? '';
      assert(portrait);
    }
    const src = id + '.mp4',
      input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(dest + src) });
    const video = await input.getPrimaryVideoTrack(),
      audio = await input.getPrimaryAudioTrack();
    assert(video && audio && video.displayWidth === 1920 && video.displayHeight === 1080);
    const length = await video.computeDuration();
    if (id === 'suspense') {
      runtime = length;
      hook = list.find((r) => r.edit === 'title')?.text ?? '';
    }
    assert(
      Math.abs(length - (list.at(-1)?.end ?? 0)) < 0.04 &&
        Math.abs(length - (await audio.computeDuration())) < 0.05,
    );
    input.dispose();
    const { chapters, plain, srt } = timedText(list);
    const cast = list.filter((r) => r.actor);
    await writeFile(dest + 'subtitles/' + id + '.srt', srt);
    await writeFile(dest + 'subtitles/' + id + '-chapters.txt', plain);
    const reveal = list.find((s) => s.kind === 'reveal')?.start;
    assert(reveal);
    data[id] = {
      ...v,
      ...(id === 'story' ? { name: portrait + '视角' } : {}),
      src,
      poster: id + '.jpg',
      length,
      chapters,
      reveal,
      decision: list.find(
        (r) => r.edit === 'choice' || r.edit === 'detail' || r.title === '警长归票',
      )?.start,
      align: list.map((r) => [r.start, syncKey(r), r.part === 'game' ? 0 : 1]),
    };
    console.log(id, list.length, cast.length, length, chapters.length);
  }
  const pattern = /\/\*DATA\*\/\s*\{\}/;
  const page = await readFile(folder + '/screening.html', 'utf8');
  assert(pattern.test(page));
  await writeFile(
    dest + 'index.html',
    page.replace(pattern, () =>
      JSON.stringify({ episode: number, title, previous, next, cuts: data }).replaceAll(
        '<',
        '\\u003c',
      ),
    ),
  );
  const film: Film = JSON.parse(await readFile(source + 'film.json', 'utf8'));
  const cast = film.cast.map((s) => [CHARACTERS[s.character].name, s.model ?? '未标注']);
  return { number, title, runtime, hook, cast, portrait };
}
const catalog: Awaited<ReturnType<typeof prepare>>[] = [];
for (const [i, n] of episodes.entries())
  catalog.push(await prepare(n, episodes[i - 1], episodes[i + 1]));
if (series) {
  const page = await readFile(folder + '/series.html', 'utf8');
  const slot = /\/\*SHOWS\*\/\s*\[\]/;
  assert(slot.test(page));
  await mkdir('reports/series', { recursive: true });
  await copyFile(folder + '/feedback.html', 'reports/series/feedback.html');
  await writeFile(
    'reports/series/index.html',
    page.replace(slot, () => JSON.stringify(catalog).replaceAll('<', '\\u003c')),
  );
}
