import { recastRequests } from './recast.mjs';
import { REFINEMENTS } from './refinements.mjs';

export const TEMPO_DIR = 'reports/voice-audition-tempo';

function reference(name, label, locked = false) {
  const source = REFINEMENTS.find((v) => v.name === name && v.label === label);
  if (!source) throw Error('缺少精修版本 ' + name + label);
  return { ...source, base: label, locked };
}

// 只改变听过的复选 A 的播放速度。S 编号独立于上一轮重新演绎的 A1 至 A3。
function speeds(name) {
  const original = reference(name, 'A');
  return [
    original,
    ...[6, 12, 18].map((percent, i) => ({
      name,
      label: 'S' + (i + 1),
      original,
      tempo: (100 + percent) / 100,
      preset: original.preset,
      style: '原速 +' + percent + '%',
    })),
  ];
}

const mint = reference('薄荷', '02');
function take(label, voice, preset, pitch, speed, style, acting) {
  return {
    name: mint.name,
    label,
    voice,
    preset,
    pitch,
    speed,
    style,
    acting,
    compact: false,
    file: TEMPO_DIR + '/' + voice + '-' + label,
  };
}

export const TEMPO = [
  ...speeds('星璃'),
  ...speeds('柚希'),
  mint,
  take(
    'M1',
    mint.voice,
    mint.preset,
    1,
    1.02,
    '放松轻声',
    '戴圆框眼镜的文静优等生，清甜亲近。放松地用本音接朋友的话，起音轻，像想了一下才继续说。弱读助词，按意思自然连读，句尾松下来，避免逐字念稿。',
  ),
  take(
    'M2',
    'xiaohe_taiwan',
    '小何',
    2,
    1.01,
    '害羞含笑',
    '安静又有点害羞的眼镜女孩，声音小巧柔甜。先微微一怔，再忍着笑轻声说。前半句试探，后半句自然连起来，似乎终于想好要说什么，最后的疑问带一点柔和的上扬。',
  ),
  take(
    'M3',
    'huoliyingxiao_nv',
    '活力小满',
    2,
    1.02,
    '灵巧推理',
    '戴着圆框眼镜，平时斯文，一聊推理眼睛就亮了起来。清甜有灵气，像忽然发现一个细节，前几个字轻轻带过，只强调一处关键线索，后面顺势一口气说完，笑着等对方回答。',
  ),
  take(
    'M4',
    'wenroucuishou_lingling',
    '外呼凌凌',
    2,
    1.01,
    '温柔求证',
    '温柔聪慧的图书委员，声线干净柔甜。像在桌边低声和朋友核实线索，先认真倾听，再轻声接话。句中有自然的快慢起伏，落点轻柔，保留思考时的气口。',
  ),
  reference('绯樱', 'B', true),
  reference('铃兰', 'B1', true),
  reference('青岚', 'C3', true),
];

export function tempoRequests(clones, sample) {
  // 先听薄荷在质疑场景的整句追问，检查长句断句和语气。
  return recastRequests(
    clones,
    sample,
    TEMPO.filter((v) => !v.tempo),
    [1, 2],
  );
}
