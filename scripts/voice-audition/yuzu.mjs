import { DUO } from './duo.mjs';
import { recastRequests } from './recast.mjs';

export const YUZU_DIR = 'reports/voice-audition-yuzu';

const star = DUO.find((v) => v.label === 'X2');
const original = DUO.find((v) => v.name === '柚希' && v.base === 'A');
const short = DUO.find((v) => v.label === 'U2');

// 原版 A 是对照录音。新版本必须去掉 base，才能按 U2 的五句短台词重新合成。
function take(label, style, source) {
  return {
    lines: short.lines,
    ...source,
    base: undefined,
    file: YUZU_DIR + '/' + label,
    label,
    style,
  };
}

export const YUZU = [
  { ...star, base: star.label, locked: true },
  original,
  take('V1', '原版短句', original),
  take('V2', '元气快答', {
    ...original,
    speed: short.speed,
    gapMs: short.gapMs,
    // V2 末句的「サンばんさん」容易变调，沿用上一句三号的平假名读法。
    lines: [
      short.lines[0],
      short.lines[1],
      { ...short.lines[2], 3: short.lines[2][3].replace('三番さん', 'さんばんさん') },
    ],
  }),
  take('V3', '软甜快答', { ...short, pitch: original.pitch }),
  { ...short, base: short.label },
  ...DUO.filter((v) => v.locked),
];

export function yuzuRequests(clones, sample) {
  return recastRequests(clones, sample, YUZU);
}
