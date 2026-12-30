import { grokLines } from './grok.mjs';
import { recording } from './casting.mjs';

const close =
  '中文，普通话，朋友连麦时俏皮的少女，圆润柔软、细亮透气的高音区，声音轻而有笑意。接话干脆，聪明狡黠又嚣张，轻轻松松像现场即兴，得逞的坏笑，轻重分明。点名时抬高，挑衅时加快，短促爆发，尾音绝不拖。';
const bright =
  '普通话，中文游戏角色，声音轻而脆、清甜透亮的小恶魔少女，带着一点鼻腔的笑音，气息放松。跟朋友抬杠，顽皮、嚣张、自信，有些尖细的高音，带着恶作剧得逞的笑，口齿非常伶俐。点名时抬高，挑衅时加快，短促爆发，尾音绝不拖。';
const lead =
  '中文动画角色对白，普通话。顽皮、嚣张、自信的少女，有些尖细的高音，带着恶作剧得逞的笑，口齿非常伶俐。点名时抬高，挑衅时加快，短促爆发，尾音绝不拖。';

// 本轮入选的五组火山表演。每个条目的 cue 是七条原始录音中后半句前的气口，单位毫秒。
// 06、15 沿用 02 的原演绎要求，另外三组更换通用提示，保留逐句指令。
export const readings = [
  {
    code: '06',
    voice: 'xiaoxue',
    speed: 1.2,
    pitch: 0,
    duration: [6576, 6744, 5592, 7392, 9912, 5736, 5232],
    cue: [2890, 2870, 1510, 4770, 6350, 2220, 2350],
  },
  {
    code: '12',
    voice: 'peiqi',
    speed: 1.08,
    pitch: 0,
    style: close,
    duration: [6168, 6528, 4320, 6360, 8256, 5808, 4320],
    cue: [2680, 2680, 1060, 3740, 5310, 2200, 1430],
  },
  {
    code: '13',
    voice: 'qiaopinv',
    speed: 1.13,
    pitch: 0,
    style: close,
    duration: [5736, 5928, 4296, 5376, 6960, 5352, 4128],
    cue: [2430, 2350, 1210, 3200, 4350, 2150, 1360],
  },
  {
    code: '14',
    voice: 'tuanzi',
    speed: 1.1,
    pitch: 1,
    style: bright,
    duration: [5712, 6264, 4056, 6072, 6600, 4800, 4248],
    cue: [2750, 2840, 1210, 3630, 4100, 2010, 1660],
  },
  {
    code: '15',
    voice: 'myra',
    speed: 1.16,
    pitch: 1,
    duration: [5592, 5568, 4392, 5736, 6792, 4728, 3696],
    cue: [2650, 2400, 1230, 3740, 4450, 1780, 1240],
  },
];

export function colorTake(line, { voice, speed, pitch, style = lead }) {
  const base = line.request;
  if (!base.instruction.startsWith(lead)) throw Error('请复核 Grok 基准演绎');
  const request = {
    ...base,
    voiceId: 'multi_female_' + voice + '_v3_uranus_bigtts',
    instruction: style + base.instruction.slice(lead.length),
    speed,
    pitch,
  };
  return recording('grok', request);
}

export function colorJobs(film) {
  const lines = grokLines(film);
  return readings.flatMap((take) =>
    lines.map((line, i) => ({
      ...colorTake(line, take),
      name: 'Grok ' + take.code + ' / ' + (i + 1),
    })),
  );
}

// 仅在逐条听过的 06、12 原始录音上收短较长的句间空白。每对数字是移除的起止毫秒。
// 尾部多留一点空间给辅音。所有原录音和 02 的时间轴不受影响。
const cuts = {
  '06': [
    [
      [0, 155],
      [730, 880],
      [2670, 2860],
      [3850, 4030],
      [6270, 6576],
    ],
    [
      [0, 160],
      [776, 958],
      [2680, 2820],
      [4480, 4550],
      [6590, 6744],
    ],
    [
      [0, 100],
      [1260, 1490],
      [2750, 2990],
      [5240, 5592],
    ],
    [
      [0, 190],
      [905, 1065],
      [1910, 2110],
      [3120, 3200],
      [4390, 4830],
      [6100, 6250],
      [7160, 7392],
    ],
    [
      [0, 130],
      [730, 920],
      [2740, 3010],
      [3650, 3780],
      [5000, 5300],
      [6070, 6280],
      [7670, 7890],
      [8680, 8770],
      [9750, 9912],
    ],
    [
      [0, 140],
      [2100, 2210],
      [5500, 5736],
    ],
    [
      [0, 218],
      [860, 1120],
      [2210, 2310],
      [5050, 5232],
    ],
  ],
  12: [
    [
      [590, 710],
      [2640, 2770],
      [3760, 3930],
      [6030, 6168],
    ],
    [
      [610, 715],
      [2570, 2790],
      [4270, 4450],
      [6330, 6528],
    ],
    [
      [1004, 1120],
      [4060, 4320],
    ],
    [
      [660, 820],
      [3540, 3840],
      [6070, 6360],
    ],
    [
      [610, 770],
      [2190, 2330],
      [4015, 4240],
      [5180, 5340],
      [8050, 8256],
    ],
    [
      [2090, 2300],
      [5580, 5808],
    ],
    [
      [1300, 1430],
      [4090, 4320],
    ],
  ],
};
export function prepareTake(samples, reading, i) {
  if (samples.length !== reading.duration[i] * 24)
    throw Error('Grok 新录音时长改变，请重新听审 ' + reading.code + ' 第 ' + (i + 1) + ' 句');
  const intervals = cuts[reading.code]?.[i] ?? [];
  let cue = reading.cue[i] * 24,
    start = 0,
    dst = 0;
  const out = new Float32Array(samples.length);
  for (const [a, b] of [...intervals, [samples.length / 24, samples.length / 24]]) {
    const end = Math.round(a * 24),
      next = Math.round(b * 24);
    if (end < start || next > samples.length) throw Error('Grok 候选时长改变，请复核气口');
    for (let k = start; k < end; k++)
      out[dst++] = samples[k] * Math.min(1, (k - start) / 96, (end - 1 - k) / 96);
    if (end < reading.cue[i] * 24) cue -= Math.min(next, reading.cue[i] * 24) - end;
    start = next;
  }
  return { samples: out.subarray(0, dst), cue: cue / 24000 };
}

// 仅针对 02 的听审参数。eq 按 [中心频率 Hz，宽度 Hz，增益 dB]，drop 为下移的半音数。
// source 只取本片同一句新录音的共鸣包络，和实际换人重录相互独立。
export const options = [
  {
    code: '02',
    title: '原声基准',
    group: 'anchor',
    note: '你选中的 02。沿用上一轮七句原始文件，听说话时的底色。',
  },
  {
    code: '04',
    title: '厚一点',
    group: 'tone',
    note: '把共鸣位置往下移，听「教教我」的元音会不会更有厚度。',
    scale: 0.86,
    eq: [
      [420, 300, 1.4],
      [1280, 550, -2.2],
      [3380, 750, 2.7],
      [6200, 1030, 2.5],
    ],
  },
  {
    code: '05',
    title: '收毛刺',
    group: 'tone',
    note: '减弱突出的高频谐波，保留齿音，听「怎么一出局」的颗粒感。',
    scale: 0.976,
    soften: 1.12,
    eq: [
      [760, 400, -3],
      [1820, 630, -1.8],
      [5600, 1750, 2.5],
      [8000, 1300, 2],
    ],
  },
  {
    code: '08',
    title: '轻一点',
    group: 'tone',
    note: '把共鸣位置往上移，收窄中高频的尖声，听声音是否更轻巧。',
    scale: 1.075,
    eq: [
      [575, 240, -1.4],
      [1310, 400, 2],
      [2280, 540, -2.8],
      [4500, 900, -3],
      [6550, 1350, 1.8],
    ],
  },
  {
    code: '09',
    title: '暖一点',
    group: 'tone',
    note: '增加中低频的厚度，压一压尖亮的部分，留住句尾的气声。',
    scale: 0.928,
    soften: 0.46,
    eq: [
      [480, 380, 2.45],
      [1030, 310, 3],
      [1800, 600, -1.6],
      [3670, 860, -5],
      [5800, 1100, 2.35],
      [8560, 1600, 1.25],
    ],
  },
  {
    code: '07',
    title: '清透',
    group: 'guide',
    note: '借 06 的共鸣，保留 02 的语气。听「怎么」起音和最后几个字。',
    transfer: 1.08,
    ratio: 1.015,
    soften: 0.45,
    eq: [
      [600, 430, -1.5],
      [1680, 640, -1],
      [3100, 540, 1.9],
      [8000, 1800, 2.5],
    ],
    source: '06',
  },
  {
    code: '17',
    title: '明脆',
    group: 'guide',
    note: '借 12 的共鸣，突出字头的亮度，收住连续高音。',
    source: '12',
    ratio: 1.02,
    transfer: 1.21,
    soften: 0.6,
    eq: [
      [495, 310, -1.25],
      [1270, 560, 2.7],
      [2600, 500, -2.9],
      [5330, 1130, 2.9],
      [7820, 1440, 2.05],
    ],
  },
  {
    code: '16',
    title: '俏皮',
    group: 'guide',
    note: '借 13 的共鸣，让咬字更靠前。听快嘴时有没有电音感。',
    source: '13',
    ratio: 1.05,
    transfer: 1.42,
    soften: 0.28,
    eq: [
      [750, 270, -2.65],
      [1550, 340, -2.8],
      [2750, 720, 2.7],
      [5350, 1400, -1],
    ],
  },
  {
    code: '10',
    title: '柔甜',
    group: 'guide',
    note: '借 14 的共鸣，在轻声部分多留一点柔软的气息。',
    source: '14',
    ratio: 0.97,
    transfer: 1.24,
    eq: [
      [580, 270, 1.4],
      [1090, 340, -1.4],
      [2260, 770, 1.4],
      [4750, 1500, -1.7],
      [7800, 1750, 2],
    ],
  },
  {
    code: '11',
    title: '温润',
    group: 'guide',
    note: '借 15 的共鸣，听原声线少升几个调时的温润感。',
    source: '15',
    ratio: 0.94,
    transfer: 1.1,
    soften: 0.32,
    eq: [
      [480, 330, 2.2],
      [1380, 390, -3.4],
      [3350, 830, -1.8],
      [6920, 1850, 3],
    ],
  },
  {
    code: '18',
    title: '微降',
    group: 'drop',
    note: '02 整体降 1.4 个半音，共鸣随之下移。听尖细感是否来自音高。',
    drop: 1.4,
    eq: [],
  },
  {
    code: '19',
    title: '低而亮',
    group: 'drop',
    note: '02 降 2.5 个半音，再把共鸣往回提，保留咬字的亮度。',
    drop: 2.5,
    scale: 1.115,
    soften: 0.2,
    eq: [
      [510, 320, -1.5],
      [1840, 320, 1.5],
      [6650, 1400, 2.7],
    ],
  },
  {
    code: '20',
    title: '清亮降调',
    group: 'drop',
    note: '02 降 1.9 个半音，再借 13 的共鸣。听快嘴时的清晰度。',
    source: '13',
    drop: 1.9,
    transfer: 1.02,
    soften: 0.21,
    eq: [
      [470, 260, -1],
      [1240, 510, 1.4],
      [3850, 440, -1.65],
      [6230, 1460, 2.6],
    ],
  },
  {
    code: '21',
    title: '柔和微降',
    group: 'drop',
    note: '02 降 1.15 个半音，再借 14 的共鸣。听笑意和收尾。',
    source: '14',
    drop: 1.15,
    transfer: 1.23,
    soften: 0.47,
    eq: [
      [645, 420, 1.9],
      [2870, 610, -1.5],
      [7250, 1480, 2.9],
    ],
  },
  {
    code: '06',
    title: '清透新录',
    group: 'take',
    note: '沿用 02 的演绎提示，换成更轻的底声，收短了几处空白。',
  },
  {
    code: '12',
    title: '明脆新录',
    group: 'take',
    note: '明亮有活力的底声，字头更利落，收短了几处空白。',
  },
  {
    code: '13',
    title: '俏皮新录',
    group: 'take',
    note: '和 GEMINI、DeepSeek 共用基础音色。听竞选时两人接话能否分清。',
  },
  {
    code: '14',
    title: '柔甜新录',
    group: 'take',
    note: '和 OPUS 共用基础音色，语气更俏皮。听反问里的笑意。',
  },
  {
    code: '15',
    title: '原声线新录',
    group: 'take',
    note: 'Myra。沿用 02 的基础音色和演绎提示，火山音高设置从 +4 降到 +1。',
  },
];
