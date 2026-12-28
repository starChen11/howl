import { CAST, JAPANESE, LINES } from './cast.mjs';

export const FINALS_DIR = 'reports/voice-audition-finals';
export const ORIGINAL = ['T0', 'Y1', 'J0'];
export const PICK = ['T2', 'Y2', 'J2'];
export const originalClip = (actor, scene) =>
  'reports/voice-audition-ja/' + ['A0', 'B1', 'A2'][actor] + scene + '.json';
export const VERSIONS = [
  { T0: '原版', T1: '自然元气', T2: '清甜可爱', T3: '日系萌音' },
  { Y1: '温柔小雅 · 原版', Y2: '温柔小雅 · 紧凑' },
  { J0: '原版', J1: '轻度降噪', J2: '中度降噪' },
];

// 同一段对话只有一个雪音原始录音、两句堇雾原始录音。不同的处理强度共用录音。
export const DIALOGUE = [
  [
    0,
    '诶，等一下嘛！我怎么感觉七号刚刚说的话有点奇怪呀？',
    'ねえ、ちょっと待って！　さっきの七番さんの話、なんか変じゃない？',
    '忽然想起一个疑点，轻快地插话。',
  ],
  [
    2,
    '哦？你刚刚不是还在帮七号说话吗？怎么突然就变卦了呢？',
    'あれ？　さっきまで七番さんのこと、かばってたよね？　急にどうしたの？',
    '抓住朋友刚刚的矛盾，先惊讶，再带一点得意的笑意追问，别喊。',
  ],
  [
    1,
    '先别急着下结论。桃奈，你能具体说说，你觉得哪里不对吗？',
    'まあ、結論を急がないで。ももな、どこが変だと思ったのか、もう少し詳しく聞かせてくれる？',
    '轻声接住上一句的质疑，稳住气氛，温柔地请桃奈解释，别拖尾。',
  ],
  [
    0,
    '唔……因为他说自己一直怀疑三号，可是刚刚明明把票投给了五号呀！',
    'うーん、だって、ずっと三番さんを疑ってたって言うのに、さっき投票したのは五番さんだよ！',
    '先犹豫一拍，然后理直气壮地解释，重读三号、五号。',
  ],
  [
    2,
    '哎呀，这么一说，确实有点意思呢。',
    'へえ、そう言われてみれば、たしかに面白いね。',
    '听懂了，带笑放低声音，意犹未尽。',
  ],
];

const peach = {
  T1: [
    '日常元气，像在和朋友聊天。起句轻快明亮，笑意自然，停顿短，收尾利落，音区保持本色。',
    0,
    1.04,
  ],
  T2: [
    '清甜可爱，亲近柔软，含笑开口，有一点小委屈。问句尾音轻轻抬起，很快收住。像和熟人说悄悄话一样自然。',
    1,
    1,
  ],
  T3: [
    '日系动画游戏的活泼可爱配音。开头惊讶，语调跳跃明显，语气词带表情，轻快有弹性，嘴角带笑，避免尖叫。',
    2,
    1.02,
  ],
};
const cues = {
  日常: '发现疑点时轻扬，后半句带着好奇。',
  推理: '带着认真和疑惑快速追问，三、五、九号说清楚。',
  反击: '先是意外，再委屈地为自己辩解，反问句带点不服气。',
  遗言: '放低声音，收住笑意，先有些失落，最后温柔地叮嘱。',
  查验: '认真笃定，数字和肯定、否定逐个讲清楚，不要拖长语气。',
};

const common = '用自然的东京标准日语，像和朋友当面玩人狼游戏一样接话。';

export function dialogueTake(id, [actor, , line, cue], language = 'ja') {
  const [acting, pitch, speed] = peach[id] ?? [CAST[actor].style + '。', 0, 1];
  const intro = language === 'zh' ? '用自然的普通话，像和朋友当面玩狼人杀一样接话。' : common;
  return {
    pitch,
    speed,
    text: id === 'Y1' && language === 'ja' ? '……' + line : line,
    instruction: intro + acting + cue,
  };
}

export function* finalRequests(clones) {
  const sources = {
    T0: clones[0],
    T1: clones[0],
    T2: clones[0],
    T3: clones[0],
    Y1: CAST[1].preset,
    J0: clones[2],
  };
  for (const [id, voiceId] of Object.entries(sources)) {
    const [acting, pitch, speed] = peach[id] ?? ['', 0, 1];
    const base = { voiceId, pitch, speed };
    if (peach[id]) {
      for (const [i, [tag]] of LINES.entries()) {
        yield {
          ...base,
          name: id + '-' + i,
          text: JAPANESE[tag],
          instruction: common + acting + cues[tag],
        };
      }
    }
    for (const [i, turn] of DIALOGUE.entries()) {
      if (!(id in VERSIONS[turn[0]])) continue;
      yield { voiceId, name: id + '-d' + i, ...dialogueTake(id, turn) };
    }
  }
}
