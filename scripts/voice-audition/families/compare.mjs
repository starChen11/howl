import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dir, main, reserve } from './cast.mjs';
import { creditLine, attribution } from './album.mjs';
import { portrait } from './listen.mjs';
import { second, trials, retakes, picks } from './take-two.mjs';

const roster = [...main, ...reserve];
export const refs = {
  gpt: [10, 22],
  claude: [10, 27],
  grok: [10, 34],
  gemini: [10, 40],
  deepseek: [11, 17],
  seed: [11, 36],
  qwen: [13, 47],
};
const videos = { 10: 'BV1NiHn6RExP', 11: 'BV1ctpD6iE51', 13: 'BV116nt63ED1' };
const notes = {
  gpt: ['轻声留悬念', '短句、冷收尾'],
  claude: ['明亮，咬字轻', '带笑纠正'],
  gemini: ['得意地拖长音', '软声撒娇'],
  deepseek: ['急着辩白', '惊讶反问'],
  grok: ['尖亮，抢话快', '低声调侃'],
  kimi: ['轻声读笔记', '沉静、有气声'],
  glm: ['利落提醒', '懒懒地拆台'],
  qwen: ['俏皮哄人', '柔声试探'],
  seed: ['平稳地解围', '爽快接话'],
  minimax: ['首字偏轻', '兴奋叫停'],
};

function stem(t) {
  return t.id + (t.choice === picks[t.key] ? '' : '-alt');
}

// 试音页和配乐版共用同一份处理后的干声。旧版仅统一电平与首尾留白。
export async function writeTake(page, files, dest, slug, data) {
  const wav = await page.evaluate((clip) => globalThis.HowlVoices.audition(clip), data);
  const name = '/audio/' + slug + '.wav';
  await writeFile(dest + name, Buffer.from(wav, 'base64'));
  files.set(name, dest + name);
}

export async function prepareComparison(page, files) {
  await mkdir(second + '/audio', { recursive: true });
  for (const { id, choice } of trials) {
    if (choice === 'A')
      await writeTake(page, files, second, id + '-old', {
        id,
        mp3: await readFile(dir + '/audio/' + id + '.mp3', 'base64'),
        original: true,
      });
  }
  for (const t of [...trials, ...retakes]) {
    const { audio } = JSON.parse(await readFile(t.path, 'utf8'));
    await writeTake(page, files, second, stem(t), { id: t.id, mp3: audio, original: false });
  }
}

export function reference(key) {
  if (!refs[key]) return '<span class="guess">按群像试配</span>';
  const [episode, time] = refs[key];
  return `<a class="ref" href="https://www.bilibili.com/video/${videos[episode]}/?t=${time}" target="_blank" rel="noreferrer" title="在 B 站打开牢大百科第 ${episode} 期">第 ${episode} 期 · 00:${time} ↗</a>`;
}

export async function writeComparison() {
  const rows = roster
    .map((a, i) => {
      const key = a.key;
      const [first, other] = trials.filter((t) => t.key === key);
      const track = (slug, label, note, used = false) =>
        `<button data-track="${slug}" data-label="${label}" ${used ? 'class="used"' : ''} aria-label="${a.name} ${label}，${note}${used ? '，已入片' : ''}"><b>${label}</b><span>${note}</span>${used ? '<i>入片</i>' : ''}</button>`;
      const candidate = (t, n) => track(stem(t), t.choice, notes[key][n], t.choice === picks[key]);
      return `<article id="${key}" data-name="${a.name}" style="--brand:${a.color}">
    <div class="model">${portrait(a, '../')}<div><small>${i === 9 ? '备选' : String(i + 1).padStart(2, '0') + ' 号'}</small><strong>${a.name}</strong></div></div>
    <div class="quote"><p>${first.text}</p>${reference(key)}</div>
    ${track(first.id + '-old', '旧版', '首轮原声')}${candidate(first, 0)}${candidate(other, 1)}
    <div class="pick"><button class="row" aria-label="${a.name} 三版连听">三版连听</button>
  <select aria-label="${a.name} 的偏好"><option value="">暂不选</option><option>旧版</option><option>A</option><option>B</option><option>都不合适</option></select></div>
  </article>`;
    })
    .join('');
  const source = await readFile(new URL('./compare.html', import.meta.url), 'utf8');
  await writeFile(
    second + '/index.html',
    source.replace('<!--rows-->', rows).replace('<!--credits-->', creditLine + attribution),
  );
}
