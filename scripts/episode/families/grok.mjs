import { casting, recording } from './casting.mjs';

const style =
  '普通话，年轻女生，明快灵动，开口就有笑意。像和熟人面对面玩桌游，喜欢接茬，有点小得意。用自己自然的音区，连贯地说，保留自然换气。';
const directions = [
  '先笑着插一句，接着大方地把活揽过来。',
  '喊小猫时亲昵一点，烫嘴像在开玩笑。换口气，把最后的反问轻轻抛给她。',
  '第一句果断。想象自己真的变成猫爬架，后半句说着说着快笑出来了。',
  '调侃她的时候有点坏，接着认真想想，声音轻下来。',
  '像在桌上给朋友理顺先后，出九号很坚决，最后一句放缓。',
  '有点不好意思地承认差点猜错，后半句越说越好笑。',
  '对面是熟朋友，假装诚恳地请教，然后憋着笑反问她。',
];

export const voices = ['dacey', 'huoliyingxiao_nv', 'lisaamused', 'peiqi', 'myra'];
export function grokLines(film) {
  const lines = casting(film).filter((t) => t.name === 'Grok');
  if (lines.length !== directions.length) throw Error('请核对本局 Grok 的演绎');
  return lines;
}
export function take(line, i, voice) {
  const request = {
    ...line.request,
    voiceId: 'multi_female_' + voice + '_v3_uranus_bigtts',
    pitch: 0,
    speed: 1.06,
    instruction: style + directions[i],
  };
  return { ...recording('grok', request), name: 'Grok ' + voice + ' ' + (i + 1) };
}
export function control(line) {
  return { ...recording('grok', { ...line.request, pitch: 0 }), name: 'Grok 原调对照' };
}
export function auditionJobs(film) {
  const lines = grokLines(film);
  return [control(lines[1]), ...voices.flatMap((v) => lines.map((line, i) => take(line, i, v)))];
}
