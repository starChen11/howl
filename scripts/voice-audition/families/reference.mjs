// 重放上轮干声和本轮三组完整台词。读写均限本机试镜目录。
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { main, reserve } from './cast.mjs';
import { creditLine, attribution } from './album.mjs';
import { portrait } from './listen.mjs';
import { second } from './take-two.mjs';
import { refs, reference, writeTake } from './compare.mjs';
import { third, finalists, picks, selected } from './third.mjs';

export async function prepareReference(page, files) {
  await mkdir(third + '/audio', { recursive: true });
  for (const { id, slug, path, tuning } of finalists) {
    const { audio } = JSON.parse(await readFile(path, 'utf8'));
    await writeTake(page, files, third, slug, { id, mp3: audio, tuning });
  }
}

export async function writeReference() {
  const roster = [...main, ...reserve];
  const actors = roster.map((a, i) => ({
    key: a.key,
    name: a.name,
    tag: a.tag,
    image: '../reference/' + a.image,
    color: a.color,
    x: a.x,
    y: a.y,
    seat: i === main.length ? '备选' : String(i + 1).padStart(2, '0'),
    reference: reference(a.key),
    pick: picks[a.key],
  }));
  const buttons = actors
    .map(
      ({ key, seat, name, color }, i) =>
        `<button data-actor="${key}" style="--ink:${color}"><small>${seat}</small>${portrait(roster[i], '../')}<b>${name}</b><span class="mark"></span></button>`,
    )
    .join('');
  const previous = selected.every((t) => existsSync(second + '/audio/' + t.id + '.wav'));
  const lines = selected.map(({ key, text, id }) => {
    const clips = Object.fromEntries(
      finalists.filter((t) => t.id === id).map((t) => [t.choice, 'audio/' + t.slug + '.wav']),
    );
    if (previous) clips['上轮'] = '../second/audio/' + id + '.wav';
    return { key, text, clips };
  });
  const source = await readFile(new URL('./reference.html', import.meta.url), 'utf8');
  const data = JSON.stringify({ actors, lines, previous, order: Object.keys(refs) }).replaceAll(
    '<',
    '\\u003c',
  );
  await writeFile(
    third + '/index.html',
    source
      .replace('<!--cast-->', buttons)
      .replace('<!--credits-->', creditLine + attribution)
      .replace('__AUDITION__', () => data),
  );
}
