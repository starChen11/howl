import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dir, main, twins, reserve } from './cast.mjs';
import { takes } from './readings.mjs';
import { attribution, checkReferences, creditLine } from './album.mjs';

export function portrait(a, prefix = '') {
  return `<span class="face"><img src="${prefix}reference/${a.image}" style="left:${50 - 2.45 * a.x}%;top:${49 - 4.36 * a.y}%;" alt=""></span>`;
}
export async function listen() {
  await checkReferences();
  await mkdir(dir + '/audio', { recursive: true });
  for (const { id, path } of takes) {
    const { audio } = JSON.parse(await readFile(path, 'utf8'));
    const bytes = Buffer.from(audio, 'base64');
    if (bytes.length < 5000) throw Error('试听文件缺失 ' + id);
    await writeFile(dir + '/audio/' + id + '.mp3', bytes);
  }
  await writeListeningPage(dir, takes);
}

export async function writeListeningPage(dest, recordings, choices) {
  const prefix = choices ? '../' : '';
  const groups = [
    ['主阵容', main],
    ...(!choices ? [['同族双型号', twins]] : []),
    ['备选', reserve],
  ];
  const reading = (t) => `<button data-track="${t.id}"><span>▶</span>${t.text}</button>`;
  const picks = groups
    .map(
      ([label, list]) =>
        `<div class="group">${label}</div><div class="grid">${list.map((a) => `<button data-model="${a.key}" style="--brand:${a.color}">${portrait(a, prefix)}<b>${a.name}</b></button>`).join('')}</div>`,
    )
    .join('');
  const sheets = groups
    .flatMap(([label, list]) =>
      list.map(
        (
          a,
          i,
        ) => `<article hidden id="${a.key}" style="--brand:${a.color}"><a href="${prefix}reference/${a.image}" title="查看原设大图"><img class="figure" src="${prefix}reference/${a.image}" alt="${a.name} 原设立绘"></a>
<div class="reading"><span class="seat">${label}${list.length === 9 ? '　/　' + (i + 1) + ' 号' : ''}${choices ? '　/　定选 ' + choices[a.key] : ''}</span><h2>${a.name}</h2>
<p class="character">${a.temper}</p>
<div class="lines">${recordings
          .filter((t) => t.key === a.key)
          .map(reading)
          .join('')}</div>
<div class="footer"><button class="all">连续试听</button><button class="loop">重听本句</button><button class="pause">暂停</button></div>
</div></article>`,
      ),
    )
    .join('');
  const source = await readFile(new URL('./listen.html', import.meta.url), 'utf8');
  const html = source
    .replaceAll('__LISTEN_TITLE__', choices ? '中文声线定选' : '中文声线试镜')
    .replace('__FILM__', choices ? '../../productions/half-vote/index.html' : 'index.html')
    .replace('__ALBUM__', prefix + 'album.html')
    .replace('__FORMAT__', choices ? 'wav' : 'mp3')
    .replace('<!--picks-->', picks)
    .replace('<!--sheets-->', sheets)
    .replace('<!--credits-->', creditLine + attribution);
  await writeFile(dest + '/listen.html', html);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await listen();
