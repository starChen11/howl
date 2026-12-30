// 《警长，顺序反了！》07 × 14 复选 B。与中文试镜 03 的同名候选无关。
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { campaign, firstDay, firstCall, secondDay, secondCall, interview } from './script.mjs';

const bright =
  '普通话，中文游戏角色，声音轻而脆、清甜透亮的小恶魔少女，带着一点鼻腔的笑音，气息放松。跟朋友抬杠，顽皮、嚣张、自信，有些尖细的高音，带着恶作剧得逞的笑，口齿非常伶俐。点名时抬高，挑衅时加快，短促爆发，尾音绝不拖。';

export const grok14 = {
  code: '14',
  voice: 'tuanzi',
  speed: 1.1,
  pitch: 1,
  style: bright,
  duration: [5712, 6264, 4056, 6072, 6600, 4800, 4248],
  cue: [2750, 2840, 1210, 3630, 4100, 2010, 1660],
};

// 按原句顺序保存升调量和 07 共鸣参照的处理参数，仅供重做复选。
export const grokB = {
  code: 'B',
  title: '提亮 14 的原声',
  group: 'old',
  note: '用 14 的原录音，保留这一次的换气和连读，逐句略微提速升调，再向 07 的音色靠近。',
  id: '14',
  up: [1.6, 1.55, 1.4, 1.37, 1.78, 1.18, 1.72],
  transfer: 0.91,
  ratio: 1.02,
  soften: 0.12,
  eq: [
    [450, 350, -1.66],
    [1500, 460, -1.3],
    [3100, 720, 2.6],
    [5420, 1200, 1.65],
    [8850, 1500, -1.3],
  ],
};

// 原请求 ID 关联台词与演绎提示，SHA-256 锁定听审过的成品，避免换到同名重录或重复调音。
const approved = [
  ['grok-e2cc943649527fc5bb', '3b95287ea7a9cc4022d375b27b078be07ed3e2179efb23770e6cdebedf8d5b93'],
  ['grok-21fcd866596114ab1b', '5d1d54c153530f5e354555eeed292151072859d5549dff9116f62929b8f915d8'],
  ['grok-cfda47518b05dff4ff', '6a8b2974d80d3ddabece06a607e3c2458d08306da3f0498270f01d60cdc22733'],
  ['grok-aeb20e79511562a538', 'b6ea6bede35580aa50153488daed23daf1d7f0eebec20952b45adda876f2984b'],
  ['grok-c61785a2a03657949f', '6d6183918b9fb9f347fa7c0f16d15f74fe8d1a62d69d6b0ff786834793071431'],
  ['grok-c3d1b3122c92378c88', '26ccf3def83a4f4e86277a96b55cf131a0248d8ebbe99367b240aad6e64c51b7'],
  ['grok-91d1d81d9a367bff92', 'f86a14487e3e024aa60ed031cd14f90d7faaac5da306463580abd9c52d962906'],
];
const lines = [
  campaign[5],
  firstDay[5],
  firstCall,
  secondDay[5],
  secondCall,
  interview.find(([, answer]) => answer === 5)[3],
  interview.find(([ask]) => ask === 5)[2],
];

export const grokFinalTakes = lines.map(([text, cue], i) => {
  const [id, sha256] = approved[i];
  const { style, voice, pitch, speed } = grok14;
  const request = {
    text,
    voiceId: 'multi_female_' + voice + '_v3_uranus_bigtts',
    language: 'zh',
    instruction: style + cue,
    pitch,
    speed,
    bitRate: 160000,
  };
  return {
    key: 'grok',
    name: 'Grok',
    id,
    choice: grokB.code,
    text,
    request,
    style,
    sha256,
    source: 'reports/productions/half-vote/grok-07-14/audio/B-' + i + '.wav',
  };
});

export async function readGrokB({ id, request, source, sha256 }) {
  // 干声页也可单独生成。台本改动后，不能把新的字幕配给旧的录音。
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 18);
  if (id !== 'grok-' + digest) throw Error('Grok 复选 B 的台词或演绎已变动，请重新核对 ' + id);
  const wav = await readFile(source);
  if (createHash('sha256').update(wav).digest('hex') !== sha256)
    throw Error('Grok 复选 B 与定稿不符，请核对 ' + source);
  return wav;
}
