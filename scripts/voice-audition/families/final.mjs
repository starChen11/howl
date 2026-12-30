// 主创在「中文试镜 03」的定选。上轮指试听页使用的第二轮入片版，DOUBAO 为 A。
// 一律用已试听的 WAV，保留每句的补录、后期和原始请求，不对共享的预设做去重。
import { copyFile, mkdir } from 'node:fs/promises';
import { dir } from './cast.mjs';
import { chosen, second } from './take-two.mjs';
import { finalists, third } from './third.mjs';
import { writeListeningPage } from './listen.mjs';

export const finalDir = dir + '/final';
export const choices = Object.freeze({
  gpt: 'C',
  claude: 'C',
  gemini: 'C',
  deepseek: 'C',
  grok: 'C',
  kimi: 'C',
  glm: 'C',
  qwen: 'C',
  seed: '上轮',
  minimax: 'C',
});

export const finalTakes = chosen.map((previous) => {
  const { id, key, name } = previous;
  const choice = choices[key];
  const fromSecond = choice === '上轮';
  const take = fromSecond
    ? previous
    : finalists.find((t) => t.id === id && t.key === key && t.choice === choice);
  if (!take || (fromSecond && take.choice !== 'A'))
    throw Error('无法定位定选声线 ' + name + ' ' + id);
  const source = fromSecond
    ? second + '/audio/' + id + '.wav'
    : third + '/audio/' + take.slug + '.wav';
  return { ...take, source };
});

export async function prepareFinal(_page, files) {
  await mkdir(finalDir + '/audio', { recursive: true });
  for (const { id, source } of finalTakes) {
    const name = '/audio/' + id + '.wav';
    await copyFile(source, finalDir + name);
    files.set(name, finalDir + name);
  }
  await writeListeningPage(finalDir, finalTakes, choices);
}
