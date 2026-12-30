// 只对照主创指定的 07 音色和 14 人声质感。两条参照复用听过的 WAV，不重新处理。
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { wave } from '../../../src/client/voice-audio.ts';
import { dest } from './casting.mjs';
import { grokLines } from './grok.mjs';
import { colorTake, readings } from './grok-colors.mjs';
import { match, resample } from './grok-master.mjs';
import { tone } from './grok-spectrum.mjs';
import { decode } from './pack-grok.mjs';

const check = {
  14: [
    '11e6ae29ea478d7f',
    '53cb2e129b2b80ca',
    'debcc655e09ce11d',
    '1dbe7d89c14454cd',
    'eacf1ba746d304ad',
    'dde8856e7df0b004',
    '84f0cd4f105ea650',
  ],
  '07': [
    '4a4eb5fef412fb5c',
    '10aba5ec35ddde35',
    '72099d540a1ec2b8',
    '7d8bc167eadc2120',
    'a0d949c5c6b3e322',
    '2125da0adc3ff5d9',
    'c8522e2be28011d1',
  ],
};
const base = readings.find((v) => v.code === '14');

// up 是每句用回放速度提升的半音数，兼顾音高、连读和气口。cue 对应处理前的毫秒数。
export const focusOptions = [
  {
    code: '07',
    title: '音色参照',
    group: 'anchor',
    note: '上轮 07。听清亮的高音、短促的起音和「怎么」的反问。',
  },
  {
    code: 'A',
    title: '保留 07 的语气',
    group: 'old',
    note: '用 07 的原录音，保留音高和停顿，参考 14 的共鸣，柔化元音里的金属感。',
    id: '07',
    transfer: 0.43,
    ratio: 1.03,
    soften: 0.69,
    eq: [
      [520, 340, 0.75],
      [1550, 430, -1.8],
      [3150, 750, -1],
      [5690, 1200, -0.6],
      [8250, 1600, 3.7],
    ],
  },
  {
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
  },
  {
    code: 'C',
    title: '松弛带笑',
    group: 'fresh',
    note: '用 14 的基础音色重新录，留出笑和吸气的空间，再把高音和共鸣调近 07。听「哟」和「烫嘴啊」。',
    recording: {
      speed: 0.94,
      pitch: 0,
      style:
        '中文普通话，朋友之间打游戏实时连麦。天生很清亮、有穿透力的高音少女，讲话位置靠前，轻而透，尾音里透出一点坏笑。带着笑意一口气抢话，句首跳起来，最后几个字又快又脆，短收。语气自信又促狭，像忍不住要逗对方的活人。',
      cue: [3260, 3320, 1490, 4270, 5850, 2380, 1710],
      duration: [6864, 7296, 4752, 7080, 8976, 5784, 4536],
    },
    up: [3.5, 3.05, 3, 3.25, 3.8, 3.4, 3.25],
    transfer: 0.95,
    ratio: 1,
    soften: 0.2,
    eq: [
      [630, 360, -1.5],
      [1320, 420, -1.3],
      [2770, 520, 1.5],
      [3580, 600, 3.35],
      [5370, 1140, 2.45],
      [8670, 1280, -0.6],
    ],
  },
  {
    code: 'D',
    title: '清脆反问',
    group: 'fresh',
    note: '用 14 的基础音色，照 07 的演绎提示重录。重音更靠前，听反问是否还留着那股俏皮劲儿。',
    recording: {
      speed: 1.12,
      pitch: 3,
      cue: [2400, 2790, 1280, 3650, 4900, 2260, 1610],
      duration: [5424, 6312, 4008, 6120, 7560, 5424, 4200],
    },
    up: [1.1, 0.47, 0.26, 0.29, 1.16, 1.22, 1.1],
    transfer: 1.03,
    ratio: 1,
    soften: 0.14,
    eq: [
      [540, 360, -1.3],
      [1470, 440, -1.8],
      [2470, 680, 1.2],
      [3500, 790, 3.1],
      [5340, 1020, 2],
      [7800, 1750, 0.4],
    ],
  },
  {
    code: '14',
    title: '人声参照',
    group: 'anchor',
    note: '上轮 14。听「教教我」的收尾、吸气的位置和话里的笑意。',
  },
];

function pickup(line, recording) {
  return colorTake(line, { voice: base.voice, ...recording });
}
export function focusJobs(film) {
  const lines = grokLines(film);
  return focusOptions
    .filter((v) => v.recording)
    .flatMap(({ code, recording }) =>
      lines.map((line, i) => ({
        ...pickup(line, recording),
        name: 'Grok ' + code + ' / ' + (i + 1),
      })),
    );
}

export async function focusVersions(tab, line, i) {
  const parts = {},
    anchors = {};
  for (const code of ['07', '14']) {
    const wav = await readFile(dest + '/grok-timbre/audio/' + code + '-' + i + '.wav');
    if (!createHash('sha256').update(wav).digest('hex').startsWith(check[code][i]))
      throw Error('请核对 Grok ' + code + ' 参照录音，第 ' + (i + 1) + ' 句');
    const cue = code === '07' ? (line.edit.patches[0]?.[0] ?? 1.17) : base.cue[i] / 1000;
    parts[code] = { wav, cue };
    anchors[code] = Float32Array.from(
      new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2),
      (v) => v / 32768,
    );
  }
  const model = anchors['07'];
  for (const p of focusOptions) {
    if (p.group === 'anchor') continue;
    let x, cue;
    if (p.recording) {
      x = await decode(tab, pickup(line, p.recording));
      if (x.length !== p.recording.duration[i] * 24)
        throw Error('请复核 Grok ' + p.code + ' 新录音时长和剪点');
      cue = p.recording.cue[i] / 1000;
    } else {
      x = anchors[p.id];
      cue = parts[p.id].cue;
    }
    if (p.up) {
      const speed = 2 ** (p.up[i] / 12);
      x = resample(x, speed, 0, Math.round(x.length / speed));
      cue /= speed;
    }
    const y = tone(x, p, p.id === '07' ? anchors['14'] : model);
    const pcm = match(y, model, y.length / model.length);
    parts[p.code] = { wav: Buffer.from(await wave(pcm).arrayBuffer()), cue };
  }
  return parts;
}
