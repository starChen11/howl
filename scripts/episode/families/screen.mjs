import { readFile, writeFile } from 'node:fs/promises';
import { FAMILY_DESCRIPTION } from '../../../src/shared/studio-description.ts';
import { main, credits } from '../../voice-audition/families/cast.mjs';
import { choices } from '../../voice-audition/families/final.mjs';
import { dest } from './casting.mjs';
import { sources } from './portraits.mjs';

export async function page(file, data) {
  const html = await readFile(new URL('./' + file, import.meta.url), 'utf8');
  return html
    .replace('%%ORIGINAL%%', credits.original)
    .replace('%%CATALOGUE%%', credits.catalogue)
    .replace('%%SHARE%%', credits.share)
    .replace('%%MATERIAL%%', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
}

export async function writePortraits(actors = main) {
  const cast = actors.map((a) => {
    const [avatar, ...poses] = sources(a).map((path) => '.' + path);
    return {
      key: a.key,
      name: a.name,
      tag: a.tag,
      temper: a.temper,
      image: a.image,
      avatar,
      poses,
    };
  });
  await writeFile(dest + '/portraits.html', await page('portraits.html', cast));
}

export async function writeScreen(rows) {
  const clock = (s) => new Date(Math.floor(s) * 1000).toISOString().slice(14, 19);
  const cast = main.map((a, i) => ({
    key: a.key,
    name: a.name,
    temper: a.temper,
    seat: i + 1,
    avatar: '.' + sources(a)[0],
    choice: choices[a.key],
  }));
  const html = await page('screen.html', { cast, rows });
  await writeFile(dest + '/half-vote-description.txt', FAMILY_DESCRIPTION);
  await writeFile(dest + '/index.html', html.replace('%%DURATION%%', clock(rows.at(-1).end)));
  await writePortraits();
  await writeFile(
    dest + '/chapters.txt',
    rows
      .filter((r) => r.chapter)
      .map((r) => clock(r.start) + ' ' + r.chapter)
      .join('\n') + '\n',
  );
}
