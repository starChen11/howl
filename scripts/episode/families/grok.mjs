import { casting, recording } from './casting.mjs';
import { initialTakes } from '../../voice-audition/families/final.mjs';

// 仅用于《警长，顺序反了！》这七条已听审的 Myra 录音。剪点均在字间或句末的气口。
// start 和 cuts 以 10 ms 为单位，对应原版起点和收短过的停顿 [剪入点, 移除长度]。
// patches 依次为原版的起止秒、补录的起止秒和回放倍率。每句单独对齐，保留原来的点名和重音。
const plan = [
  // 哟，头一回听见……  |  警徽给我吧……
  {
    id: 'grok-99cb4caf0e2c504dcc',
    start: 1,
    cuts: [],
    patches: [[2.755, 5.796, 2.965, 6.56, 1.187]],
  },
  // 小猫，你这金水……  |  我要真是……  |  你是从刀的哪一头……
  {
    id: 'grok-59b282b39bf51b4036',
    start: 2,
    cuts: [
      [61, 1],
      [417, 1],
    ],
    patches: [
      [2.6, 4.16, 2.97, 4.74, 1.178],
      [4.16, 6.264, 4.74, 6.864, 1.117],
    ],
  },
  // 「猫爬架」原版的笑意更贴合，保留全句。
  { id: 'grok-0c524a442842e96e71', start: 3, cuts: [[107, 11]], patches: [] },
  // ……有点眼熟啊  |  一号跟九号……
  { id: 'grok-61d816e6f42e141fba', start: 3, cuts: [], patches: [[3.29, 5.71, 3.77, 6.048, 1.09]] },
  // 九号，昨天是你起的头……出九号  |  我今晚……
  {
    id: 'grok-a23628927a83e95df7',
    start: 3,
    cuts: [[327, 4]],
    patches: [[3.985, 6.383, 5.212, 8.028, 1.18]],
  },
  // 我都准备……  |  九号最后那一嗓子……
  {
    id: 'grok-e95f7476d77b53a034',
    start: 3,
    cuts: [],
    patches: [[2.113, 5.225, 2.274, 5.834, 1.15]],
  },
  // 九号，教教我  |  怎么一出局……
  {
    id: 'grok-a745dd72d55b91b20d',
    start: 3,
    cuts: [],
    patches: [[1.36, 4.0317, 1.43, 4.488, 1.16]],
  },
];

export function grokLines(film) {
  const lines = casting(film, initialTakes).filter((t) => t.name === 'Grok');
  if (lines.length !== plan.length || lines.some((t, i) => t.id !== plan[i].id))
    throw Error('Grok 原录音或台词有变，请重新核对七句的剪点');
  return lines.map((line, i) => {
    const edit = plan[i];
    // 只改火山音高和速度。保留同一 Myra、整段演绎指令、正文和编码设置。
    const pickup = edit.patches.length
      ? {
          ...recording('grok', { ...line.request, pitch: 0, speed: 1 }),
          name: 'Grok 原速补录 ' + (i + 1),
        }
      : null;
    return { ...line, edit, pickup };
  });
}

export function auditionJobs(film) {
  return grokLines(film).flatMap((t) => (t.pickup ? [t.pickup] : []));
}
