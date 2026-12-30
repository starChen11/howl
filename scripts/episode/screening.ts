/** 组装可离线拷贝的三版对照页，素材与剪辑记录仍分开保存。 */
import { copyFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import { CHARACTERS } from '../../src/shared/characters';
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
  const time = (seconds: number) =>
    new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace('.', ',');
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
    const chapters: [number, string][] = [];
    for (const r of list) {
      const label =
        r.start === 0
          ? '片头'
          : r.title === '第一夜'
            ? '九人入座'
            : r.title === '警长候选人'
              ? '警长竞选'
              : r.title === '天亮公布'
                ? '第 ' + r.day + ' 天发言'
                : r.title === '警长归票' && r.kind === 'event'
                  ? '第 ' + r.day + ' 天归票'
                  : r.kind === 'reveal'
                    ? '身份揭晓'
                    : r.kind === 'question'
                      ? '赛后问答'
                      : r.kind === 'verdict'
                        ? '票选与感言'
                        : '';
      if (label && !chapters.some((c) => c[1] === label)) chapters.push([r.start, label]);
    }
    const cast = list.filter((r) => r.actor);
    const captions = cast
      .map((r, i) =>
        [
          i + 1,
          time(r.start) + ' --> ' + time(r.end - (r.edit === 'excerpt' ? 0 : 0.3)),
          r.actor + (r.kind === 'thought' ? '（心声）' : '') + '　' + r.text,
          '',
        ].join('\n'),
      )
      .join('\n');
    await writeFile(dest + 'subtitles/' + id + '.srt', captions);
    await writeFile(
      dest + 'subtitles/' + id + '-chapters.txt',
      chapters.map(([t, label]) => time(t).slice(3, 8) + ' ' + label).join('\n') + '\n',
    );
    const reveal = list.find((s) => s.kind === 'reveal')?.start;
    assert(reveal);
    data[id] = {
      ...v,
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
  return { number, title, runtime, hook, cast };
}
const catalog: Awaited<ReturnType<typeof prepare>>[] = [];
for (const [i, n] of episodes.entries())
  catalog.push(await prepare(n, episodes[i - 1], episodes[i + 1]));
if (series) {
  const page = await readFile(folder + '/series.html', 'utf8');
  const slot = /\/\*SHOWS\*\/\s*\[\]/;
  assert(slot.test(page));
  await mkdir('reports/series', { recursive: true });
  await writeFile(
    'reports/series/index.html',
    page.replace(slot, () => JSON.stringify(catalog).replaceAll('<', '\\u003c')),
  );
}
