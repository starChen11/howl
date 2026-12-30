import { recording } from './casting.mjs';
import { grokLines } from './grok.mjs';

// 03 沿用 Myra。三句直接取 02 当时那次补录的整段，另四句用相同预设、音高 0 重新表演。
// 时间以毫秒计，keep 只裁首尾和停顿。cue 是同句轮听时要对齐的后半句起点。
const bright =
  '中文动画对白，普通话。又甜又调皮的小恶魔少女，本音高而轻、脆生生的萌系少女音。带着恶作剧得逞的笑意，轻声轻气地调侃朋友，音高灵活往上挑，快速连读，中间轻声带过，收尾灵巧干脆。声音清亮自然，能听到浅浅的气息，像当面聊天。';
const plan = [
  {
    duration: 6672,
    keep: [
      [40, 2810],
      [2975, 3960],
      [4065, 6390],
    ],
    cue: 2885,
  },
  {
    duration: 6384,
    keep: [[40, 6328]],
    cue: 2800,
    speed: 1.04,
    instruction:
      '普通话，二次元小恶魔少女和好朋友斗嘴。嗓音天生高而明亮，清甜、薄透，有一点点奶音和细小的气息，轻声说出来。音头俏皮往上弹，调皮、得意又忍着笑，语速轻快，自然连读。逗面前的猫娘，笑着灵巧地叫一声小猫，停半拍。含笑挑高烫嘴啊的啊字。后半忽然认真，哪一头咬清楚，剩下的轻轻带过。',
  },
  {
    duration: 3888,
    keep: [[35, 3865]],
    cue: 975,
    speed: 1.1,
    instruction:
      bright +
      '笑嘻嘻地说自己的决定。三号清脆。后半句一口气俏皮地开玩笑，声音一边笑一边往上跳，最后猫爬架三个字又轻又脆。',
  },
  {
    duration: 6048,
    keep: [
      [30, 600],
      [760, 3540],
      [3675, 5840],
    ],
    cue: 3505,
  },
  {
    duration: 8064,
    keep: [
      [40, 750],
      [885, 2325],
      [2405, 4080],
      [4295, 5010],
      [5240, 8004],
    ],
    cue: 4640,
  },
  {
    duration: 5520,
    keep: [
      [45, 2035],
      [2140, 5480],
    ],
    cue: 2100,
    speed: 1.1,
    instruction:
      bright +
      '开头是慌慌张张的辩解，音调偏高。突然眉飞色舞地模仿起九号当时的大嗓门儿，把手拽回来了像憋不住笑一样轻轻说出来。',
  },
  {
    duration: 4320,
    keep: [
      [45, 1175],
      [1300, 4270],
    ],
    cue: 1510,
    breath: [1156, 1663, -10.5],
    speed: 1.04,
    instruction:
      '普通话，年轻女声，清甜亮丽，音调高、嗓子细，声音像细绒毛一样轻，清晰透亮，带一点气息。日常的近距离配音，明朗俏皮的少女装作若无其事，聪明又腹黑，声音轻巧松弛，接话快。开头假装很真诚，轻快地喊一声九号，撒娇似的问她教教我。停一下忍住笑，接着带笑反问，怎么一出局里的局微扬，脑子突然就好使了像一口气蹦出来，自然落下，别多念笑声。',
  },
];

export function naturalTake(line, i) {
  const edit = plan[i];
  const source = edit.instruction
    ? recording('grok', {
        ...line.request,
        instruction: edit.instruction,
        pitch: 0,
        speed: edit.speed,
      })
    : line.pickup;
  return { source, edit };
}

export function naturalJobs(film) {
  const jobs = [];
  for (const [i, line] of grokLines(film).entries()) {
    if (line.pickup) jobs.push(line.pickup);
    const { source } = naturalTake(line, i);
    if (source !== line.pickup) jobs.push({ ...source, name: 'Grok 03 · 第 ' + (i + 1) + ' 句' });
  }
  return jobs;
}
