import { SCENES, TAKES, takePath } from './sumire.mjs';

export const ORIGINALS_DIR = 'reports/voice-audition-originals';
// slot 是项目克隆声池中从 1 开始的顺序。只在本轮试配，角色编号与席位无关。
export const ORIGINALS = [
  { name: '星璃', portrait: '02', slot: 4 },
  { name: '柚希', portrait: '03', slot: 9 },
  { name: '薄荷', portrait: '04', slot: 5 },
  { name: '绯樱', portrait: '06', slot: 8 },
  { name: '铃兰', portrait: '07', slot: 7 },
  { name: '青岚', portrait: '09', slot: 6 },
];

// 闲聊、推理接替堇雾的两句，质疑接替雪音的一句。其余搭档沿用定稿。
export const GUEST = [2, 1, 2];
const sumire = TAKES.find((v) => v.take === 'C');
export function originalPath(s, i, slot) {
  const actor = SCENES[s].turns[i][0];
  if (actor === GUEST[s]) return ORIGINALS_DIR + '/voice-' + slot + '-' + s + '-' + i + '.json';
  return takePath(s, i, actor === 2 ? sumire : undefined);
}

export function* originalRequests(clones, sample) {
  for (const [s, scene] of SCENES.entries()) {
    for (const [i, [actor, , line]] of scene.turns.entries()) {
      if (actor !== GUEST[s]) {
        yield { path: originalPath(s, i), reuse: true };
        continue;
      }
      if (sample && !(s === 0 && i === 1)) continue;
      for (const { slot } of ORIGINALS) {
        yield {
          path: originalPath(s, i, slot),
          voiceId: clones[slot - 1],
          text: line.replaceAll('三番さん', 'さんばんさん'),
          instruction: '用自然的东京标准日语和朋友玩人狼游戏，像平时一样接话，吐字清楚。',
        };
      }
    }
  }
}
