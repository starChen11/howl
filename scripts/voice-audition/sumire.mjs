import { CAST } from './cast.mjs';
import { DIALOGUE, FINALS_DIR, dialogueTake } from './finals.mjs';

export const SUMIRE_DIR = 'reports/voice-audition-sumire';
export const TAKES_DIR = 'reports/voice-audition-sumire-takes';
// 固定盲听顺序，让页面、音频文件和跨浏览器反馈中的编号一致。
export const VOICES = [
  {
    name: '慵懒猫系',
    preset: '温柔淑女',
    voice: 'wenroushunv',
    pitch: 2,
    speed: 1.02,
    acting:
      '像一只聪明慵懒的小猫，娇甜松弛的中高音，轻轻带笑。开头的语气词稍微拉长，后半句灵巧干脆，咬字清楚。',
  },
  {
    name: '小恶魔系',
    preset: '小何',
    voice: 'xiaohe_taiwan',
    pitch: 2,
    speed: 1.05,
    acting:
      '甜美狡黠的小恶魔，音色清亮有弹性，假装无辜地轻轻挑起尾音。像是已经知道答案，忍着笑逗朋友，俏皮的语气变化明显。',
  },
  {
    name: '甜美俏皮系',
    preset: '儿童绘本',
    voice: 'xiaoxue',
    pitch: 1,
    speed: 1.06,
    acting:
      '明快清脆的甜嗓，笑起来像小铃铛，咬字有轻盈的跳跃感，元气十足，语调起伏明显，轻快地和朋友接话。',
  },
  {
    name: '腹黑大小姐系',
    preset: '春日部姐姐',
    voice: 'chunribu',
    pitch: 2,
    speed: 1.03,
    acting:
      '优雅而自信的大小姐，清透甜润的中高音。带着从容的笑意，有一点得意和腹黑，刻意停顿半拍再追问，句尾轻巧落下。',
  },
];

// 同一个预置音色，原版直接使用第三轮 01 的录音。字母固定，避免盲听反馈错位。
const original = VOICES[0];
export const TAKES = [
  original,
  {
    ...original,
    take: 'A',
    name: '含笑试探',
    speed: 1.04,
    compact: true,
    // 这条的笑意靠轻笑和语气词带出来，保留原句的人名、座位号和投票方向。
    phrase: (line) =>
      line
        .replace('あれ？　さっきまで', 'ふふっ、あれぇ？　さっきまで')
        .replace('あれ？　ももな', 'あれれ？　ももな')
        .replace('へえ、', 'へえ……？　')
        .replace('三番さん、どうして', '三番さん？　どうして'),
    acting:
      '用甜润的中高音，保持小猫般的从容。你早已发现破绽，忍着笑故意逗朋友。前半句装无辜，重音俏皮，反问时笑意透出来，最后的尾音轻轻勾起。',
  },
  {
    ...original,
    take: 'B',
    name: '甜中带冷',
    pitch: 1,
    speed: 1.09,
    compact: true,
    acting:
      '清甜而自信的大小姐，先从容轻笑，点到破绽时突然收起笑意，轻压低声音，精准重读关键词，短停顿，问句干脆落下，有漂亮的性格反差。',
  },
  {
    ...original,
    take: 'C',
    name: '轻声亲近',
    speed: 0.98,
    acting:
      '带着柔软娇甜的气声，像凑近朋友耳边分享小秘密，声音轻而清透，连贯地小声说，语尾轻柔地滑下，吐字仍然清晰。',
  },
  {
    ...original,
    take: 'D',
    name: '清甜灵动',
    pitch: 3,
    speed: 1.07,
    compact: true,
    acting:
      '日系动画中机灵可爱的甜嗓，声音明亮有弹性，开头带夸张一点的小惊讶，语调跳跃有旋律，咬字灵巧，短停顿，反问时俏皮地上扬。',
  },
];

export const SCENES = [
  {
    tag: '轻松闲聊',
    title: '最后一块草莓曲奇',
    turns: [
      [
        0,
        '诶？我最后一块草莓曲奇，被谁吃掉啦？',
        'えっ、わたしの最後のいちごクッキー、誰が食べたの？',
        '发现盘子空了，着急又有点委屈。',
      ],
      [
        2,
        '咦？桃奈，你嘴角上沾的是什么呀？',
        'あれ？　ももな、口の端についてるの、なあに？',
        '发现嘴角的饼干屑，故意装作好奇，含笑反问。',
      ],
      [
        1,
        '桃奈，别动。右边还沾着一点。',
        'ももな、動かないで。右のほうに、まだ少しついてる。',
        '忍着笑，温柔地提醒朋友，轻声说话。',
      ],
      [
        0,
        '啊，想起来了！刚才是我自己吃掉的……',
        'あっ、思い出した！　さっき、自分で食べちゃったんだ……',
        '一下子恍然大悟，然后不好意思地小声承认。',
      ],
      [
        2,
        '呵呵，那这次连狼人都是清白的呢。',
        'ふふっ、じゃあ、今回はじんろうさんも無実だね。',
        '开头轻轻一笑，后面一本正经地下结论，藏着调侃。',
      ],
    ],
  },
  { tag: '互相质疑', title: '七号的破绽', turns: DIALOGUE },
  {
    tag: '严肃推理',
    title: '决定性的一票',
    turns: [
      [
        1,
        '那我们来确认一下。昨天最后改票的是几号？',
        'じゃあ、確認しよう。昨日、最後に票を変えたのは何番だった？',
        '清冷沉着地引导大家回忆投票情况，简短提问。',
      ],
      [
        2,
        '是三号呀。从五号改投了九号，对吧？',
        'それは、さんばんさんだよ。五番さんから九番さんに、票を変えたよね。',
        '收起笑意，笃定地指出改票顺序，三号、五号、九号逐个读清楚。',
      ],
      [
        0,
        '诶，等一下！当时五号和九号不是平票吗？',
        'えっ、待って！　そのとき、五番さんと九番さんって、同票じゃなかった？',
        '突然想通，有点惊讶，重读平票。',
      ],
      [
        2,
        '嗯。这一票救了五号。三号，你为什么要改票？',
        'うん。その一票で五番さんは助かった。三番さん、どうして変えたの？',
        '认真推理，轻轻压低声音说出五号，稍停顿，直指三号追问，语气坚定。',
      ],
      [
        1,
        '先听听三号的解释。大家先别投票。',
        'まずは三番さんの説明を聞こう。まだ投票しないでね。',
        '平静而明确地控场，说清先别投票。',
      ],
    ],
  },
];

// 雪音 Y2 从 Y1 的原录音变速并缩短停顿。复用上轮质疑场景的三条固定录音。
export function takePath(scene, i, voice) {
  const actor = SCENES[scene].turns[i][0];
  if (voice?.take) return TAKES_DIR + '/' + voice.take + '-' + scene + '-' + i + '.json';
  if (actor === 2) return SUMIRE_DIR + '/' + voice.voice + '-' + scene + '-' + i + '.json';
  const source = actor === 0 ? 'T3' : 'Y1';
  return SCENES[scene].turns === DIALOGUE
    ? FINALS_DIR + '/' + source + '-d' + i + '.json'
    : SUMIRE_DIR + '/' + source + '-' + scene + '-' + i + '.json';
}

export function* sumireRequests(clones, sample, refine = false) {
  for (const [s, scene] of SCENES.entries()) {
    for (const [i, turn] of scene.turns.entries()) {
      const [a, , line, cue] = turn;
      if (refine) {
        yield { path: takePath(s, i, a === 2 ? original : undefined), reuse: true };
        if (a !== 2) continue;
      }
      if (sample && !(scene.turns === DIALOGUE && i === 1)) continue;
      if (a !== 2) {
        const voiceId = a === 0 ? clones[0] : CAST[1].preset;
        yield {
          path: takePath(s, i),
          reuse: scene.turns === DIALOGUE,
          voiceId,
          ...dialogueTake(a === 0 ? 'T3' : 'Y1', turn),
        };
        continue;
      }
      for (const v of refine ? TAKES.slice(1) : VOICES) {
        yield {
          path: takePath(s, i, v),
          voiceId: 'multi_female_' + v.voice + '_v3_uranus_bigtts',
          text:
            '……' +
            (refine
              ? (v.phrase ? v.phrase(line) : line).replaceAll('三番さん', 'さんばんさん')
              : line),
          pitch: v.pitch,
          speed: v.speed,
          instruction:
            '用自然的东京标准日语为日系二次元游戏里的年轻成年女性角色配音。像和朋友当面玩人狼游戏。' +
            v.acting +
            cue +
            '清晰近讲，干净的录音棚人声。',
        };
      }
    }
  }
}
