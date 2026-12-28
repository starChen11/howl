import { RECAST, recastRequests } from './recast.mjs';

export const REFINEMENTS_DIR = 'reports/voice-audition-refinements';

// 上轮入选的版本既保留原始录音，也保留当时的处理方式。新录音另存。
function previous(name, base, locked = false) {
  const source = RECAST.find((v) => v.name === name && v.label === base);
  if (!source) throw Error('缺少复选版本 ' + name + base);
  return { ...source, base, locked };
}

function variant(source, label, style, pitch, speed, acting) {
  const { name, voice, preset } = source;
  const file = REFINEMENTS_DIR + '/' + voice + '-' + label;
  return { name, voice, preset, label, file, style, pitch, speed, acting };
}

const stars = previous('星璃', 'A');
const yuzu = previous('柚希', 'A');
const lily = previous('铃兰', 'B');
const breeze = previous('青岚', 'C');

export const REFINEMENTS = [
  stars,
  variant(
    stars,
    'A1',
    '月下悄悄话',
    1,
    0.98,
    '安静爱看星星的女孩，音色清透微甜，凑近朋友悄悄分享一个发现。起声柔软，连贯轻缓，尾音像羽毛一样落下，保留清晰的实声。',
  ),
  variant(
    stars,
    'A2',
    '雀跃星光',
    3,
    1.06,
    '眼睛一亮的观星少女，甜亮灵动，像突然看见流星，开头小小地惊叹，声音有跳跃的旋律，关键字轻快突出，尾音俏皮翘起。',
  ),
  variant(
    stars,
    'A3',
    '藏着秘密',
    2,
    1.04,
    '平时寡言的神秘少女，清透甜润，带一点捉摸不透的笑意。前半句平静，停半拍等对方反应，后半句像看穿了一切，轻巧又笃定地收住。',
  ),
  yuzu,
  variant(
    yuzu,
    'A1',
    '爽快直球',
    0,
    1.07,
    '运动系短跑选手，清爽有活力，笑起来有点帅气。用结实明亮的本音直截了当地接话，短句一气呵成，结尾利落，像熟人之间的打趣。',
  ),
  variant(
    yuzu,
    'A2',
    '汽水弹跳',
    2,
    1.12,
    '很有感染力的元气少女，清甜又有弹性，像刚打开的汽水。抢着接话，抑扬起伏明显，短音跳跃，问句兴奋地往上挑。',
  ),
  variant(
    yuzu,
    'A3',
    '得意的小挑衅',
    1,
    1.03,
    '好胜心强的活泼女孩，明快甜嗓，已经想好了下一步。开头故意拖一点点，笑着重读破绽，后半句加速追问，像在跟好友较劲。',
  ),
  variant(
    { name: '薄荷', voice: 'jietingkefu_wanjun', preset: '客服婉君' },
    '01',
    '无表情的吐槽',
    2,
    1.05,
    '戴眼镜的理科女孩，冷静克制，声音清亮偏薄，表情变化很小。一本正经地说出最有趣的事实，语气平直，重音精准，句尾短促干净。',
  ),
  variant(
    { name: '薄荷', voice: 'kefunvsheng', preset: '暖阳女声' },
    '02',
    '害羞的图书委员',
    3,
    0.98,
    '戴圆框眼镜的文静书迷，温软清甜，慢热又有些天然呆。小心翼翼地开口，像在脑中核实线索，想明白后忍不住露出一点笑意，轻声询问。',
  ),
  variant(
    { name: '薄荷', voice: 'mizai', preset: '黑猫侦探社咪仔' },
    '03',
    '兴奋的小侦探',
    1,
    1.09,
    '爱推理的机灵女孩，刚抓到关键线索，兴奋地推了推眼镜。小巧甜亮的声音像连珠炮一样蹦出来，开头充满好奇，结尾得意又俏皮。',
  ),
  variant(
    { name: '薄荷', voice: 'chunribu', preset: '春日部姐姐' },
    '04',
    '从容的棋手',
    1,
    1.01,
    '下棋很厉害的眼镜学姐，声线温润，有从容的压迫感。仿佛一切都在计划中，开头缓缓微笑，关键字前略停，反问时清晰压低尾音。',
  ),
  previous('绯樱', 'B', true),
  lily,
  variant(
    lily,
    'B1',
    '暖甜陪伴',
    2,
    0.99,
    '温婉的邻家女孩，音色圆润绵软，带着安抚人的笑意。用轻柔但扎实的本音说话，字与字连起来，像递给朋友一杯热牛奶。',
  ),
  variant(
    lily,
    'B2',
    '轻盈风铃',
    3,
    1.07,
    '温柔爱笑的少女，清脆细甜，像风铃轻响。笑意从第一个字透出来，咬字有弹性，接话轻快，尾音微扬，亲切自然。',
  ),
  variant(
    lily,
    'B3',
    '含羞耳语',
    3,
    0.96,
    '有一点害羞的治愈系女孩，软软的甜嗓。像凑近好友小声说话，开头轻，语气有细腻的呼吸感，声音慢慢舒展开，尾音轻柔地收细，吐字清楚。',
  ),
  breeze,
  // 用同一表演提示为青岚试配不同预置声。只匹配音量，不套用克隆声的降噪和剪停顿。
  ...[
    ['xiaohe_taiwan', '小何', '自然快接', 1.03],
    ['huoliyingxiao_nv', '活力小满', '爽朗明快', 1.03],
    ['liuchangnv', '流畅女声', '轻甜含笑', 1.02],
  ].map(([voice, preset, style, speed], i) => ({
    ...variant(
      { name: '青岚', voice, preset },
      'C' + (i + 1),
      style,
      1,
      speed,
      breeze.acting + '中音区清亮，带一点爽朗的少年气。自然实声，吐字干净，笑意轻微。',
    ),
    compact: false,
  })),
];

export function refinementRequests(clones, sample) {
  return recastRequests(clones, sample, REFINEMENTS);
}
