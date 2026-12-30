import { readFile, writeFile } from 'node:fs/promises';
import { main, credits } from '../../voice-audition/families/cast.mjs';
import { choices } from '../../voice-audition/families/final.mjs';
import { dest } from './casting.mjs';

export async function writeScreen(rows) {
  const clock = (s) => new Date(Math.floor(s) * 1000).toISOString().slice(14, 19);
  const cast = main.map((a, i) => ({ ...a, seat: i + 1, choice: choices[a.key] }));
  const material = JSON.stringify({ cast, rows }).replaceAll('<', '\\u003c');
  const html = await readFile(new URL('./screen.html', import.meta.url), 'utf8');
  await writeFile(
    dest + '/index.html',
    html
      .replace('%%ORIGINAL%%', credits.original)
      .replace('%%CATALOGUE%%', credits.catalogue)
      .replace('%%SHARE%%', credits.share)
      .replace('%%DURATION%%', clock(rows.at(-1).end))
      .replace('%%MATERIAL%%', () => material),
  );
  await writeFile(
    dest + '/chapters.txt',
    rows
      .filter((r) => r.chapter)
      .map((r) => clock(r.start) + ' ' + r.chapter)
      .join('\n') + '\n',
  );
}
