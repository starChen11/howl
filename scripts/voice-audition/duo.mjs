import { RECAST, recastRequests } from './recast.mjs';
import { TEMPO } from './tempo.mjs';

export const DUO_DIR = 'reports/voice-audition-duo';

function reference(name, base, locked = false) {
  const pool = locked ? TEMPO : RECAST;
  const v = pool.find((x) => x.name === name && x.label === base);
  if (!v) throw Error('缺少对照录音 ' + name + base);
  return { ...v, base, locked };
}

const starB = reference('星璃', 'B');
const starA = reference('星璃', 'A');
const yuzu = reference('柚希', 'A');

// 口语短句与页面的中文意思一致。保留桃奈、改票顺序和追问对象。
const shortLines = [
  {
    1: 'あれっ、ももな、口の端のそれ、なに？',
    4: 'ふふっ、じゃあ今回はじんろうさんも無実だね。',
  },
  { 2: 'まだ決めないで、ももな。どこが変か詳しく教えて？' },
  {
    1: 'さんばんさんだよ。五番さんから九番さんに変えたよね？',
    3: 'うん、あの一票で五番さんは助かったよ。三番さん、なんで変えたの？',
  },
];

function take(source, label, style, pitch, speed, acting, lines) {
  const { name, voice, preset } = source;
  return {
    name,
    voice,
    preset,
    label,
    style,
    pitch,
    speed,
    acting,
    file: DUO_DIR + '/' + label,
    lines,
    gapMs: name === '柚希' ? 120 : 160,
  };
}

export const DUO = [
  starB,
  take(
    starB,
    'X1',
    '柔声带笑',
    1,
    1.26,
    '安静灵动的观星少女，带着柔软的气声，像微笑着在朋友耳边低声分享一个秘密。轻声起音，音量小，甜度藏在尾音里。轻快连读，弱读助词，名字后马上接话，反问时轻轻上扬。',
  ),
  take(
    starA,
    'X2',
    '轻声耳语',
    2,
    1.12,
    '声音清透的文静少女，靠近朋友轻声分享一个刚发现的小秘密，带一点气声。起句有轻巧的惊喜，笑着顺势连起来说完，收尾柔和短促。',
    // 团子会吞句首辅音，三号前加引导语，避免把座位号读残。
    [
      shortLines[0],
      { 2: 'ねえ、まだ決めないで、ももな。どこが変か詳しく教えて？' },
      { ...shortLines[2], 1: 'それは、' + shortLines[2][1] },
    ],
  ),
  take(
    { name: '星璃', voice: 'wenroucuishou_lingling', preset: '外呼凌凌' },
    'X3',
    '清亮微笑',
    3,
    1.14,
    '聪明爱笑的观星少女，声音柔亮甜润，像忍着笑和熟人轻声交流。开头灵巧，轻轻掠过次要词，一口气说到重点，语调有高低变化，尾音短而柔。',
    shortLines,
  ),
  starA,
  yuzu,
  take(
    yuzu,
    'U1',
    '元气连读',
    1,
    1.28,
    '机灵的元气少女，刚听到线索就立刻接话。用轻柔的笑音快速对话，整句像一个连贯的动作。助词轻轻带过，名字后直接接下一句，咬字清楚，不逐字强调，不拉长音。',
  ),
  take(
    yuzu,
    'U2',
    '软甜短句',
    0,
    1.22,
    '好奇又爱笑的短发少女，音色温软带甜。收到问题马上小声接话，短音跳跃，重音灵巧，像和闺蜜说悄悄话一样又软又快，尾音俏皮而利落。',
    [{ ...shortLines[0], 1: 'あっ、ももな、口の端に何ついてるの？' }, shortLines[1], shortLines[2]],
  ),
  take(
    { name: '柚希', voice: 'xiaohe_taiwan', preset: '小何' },
    'U3',
    '俏皮轻声',
    3,
    1.14,
    '反应很快的运动系女孩，笑起来有浅浅的酒窝。声音轻、甜、柔软，和好朋友一来一回地拌嘴，快速自然连读，问句的最后一个音轻巧弹起。',
    shortLines,
  ),
  take(
    { name: '柚希', voice: 'mizai', preset: '黑猫侦探社咪仔' },
    'U4',
    '灵动快嘴',
    3,
    1.15,
    '活力满满的短发女孩，声音明快清甜，像刚想通一件事就忍不住抢着说。起声轻巧，语调有弹性，前半句快，最后几个字稍放松，含着笑看朋友的反应。',
    shortLines,
  ),
  reference('薄荷', 'M3', true),
  reference('绯樱', 'B', true),
  reference('铃兰', 'B1', true),
  reference('青岚', 'C3', true),
];

export function duoRequests(clones, sample) {
  return recastRequests(clones, sample, DUO, [1, 2]);
}
