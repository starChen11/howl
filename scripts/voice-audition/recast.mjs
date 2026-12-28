import { GUEST, ORIGINALS, originalPath } from './originals.mjs';
import { SCENES } from './sumire.mjs';

export const RECAST_DIR = 'reports/voice-audition-recast';

// 用同一句日语试音。角色编号沿用初选，字母只在各自角色内比较。
const presets = {
  星璃: [
    [
      'tuanzi',
      '团子',
      '星夜轻语',
      2,
      1.02,
      '安静又有好奇心，清透的中高音，像发现一颗星星一样轻轻惊喜。吐字细腻，句末柔和地收住。',
    ],
    [
      'chunribu',
      '春日部姐姐',
      '神秘大小姐',
      3,
      1.05,
      '优雅的大小姐，清甜明亮，带一点神秘的笑意，起句轻，反问时尾音轻巧地扬起。',
    ],
  ],
  柚希: [
    [
      'xiaoxue',
      '儿童绘本',
      '元气直球',
      1,
      1.09,
      '活泼的运动系女孩，像刚赢了一局，迫不及待要开口。明亮清脆的甜嗓，短音有弹性，笑着一口气说完。',
    ],
    [
      'xiaohe_taiwan',
      '小何',
      '俏皮快嘴',
      2,
      1.08,
      '很会逗人笑的元气少女，清甜中高音，反应特别快，语调跳跃，咬字轻巧，问句调皮地挑起。',
    ],
  ],
  薄荷: [
    [
      'zhixingnv',
      '知性女声',
      '冷静推演',
      3,
      1.06,
      '戴圆框眼镜的聪明女孩，音色清亮微甜。思路很快，像推了推眼镜才开口，关键字清楚，短暂停顿，落音干净。',
    ],
    [
      'yingyujiaoxue',
      'Tina老师',
      '腼腆学霸',
      3,
      1.04,
      '内向认真的优等生，细腻清甜的声音。开头像小心翼翼在确认，想通后有点高兴，后半句轻快而笃定。',
    ],
  ],
  绯樱: [
    [
      'huoliyingxiao_nv',
      '活力小满',
      '爽朗队长',
      2,
      1.06,
      '有号召力的社团队长，明亮清甜的声线里透着英气。开头有冲劲，重音有力，问句干脆。放松地和同伴聊天，不喊。',
    ],
    [
      'qiaopinv',
      '俏皮女声',
      '傲娇反问',
      2,
      1.05,
      '自信又有点傲娇的红发女孩，甜亮有棱角，像在和对手较劲。反问有小小的挑衅，嘴硬但藏不住笑，结尾利落。',
    ],
  ],
  铃兰: [
    [
      'kefunvsheng',
      '暖阳女声',
      '暖阳微笑',
      3,
      1.01,
      '温和爱笑的治愈系女孩，像含着一颗蜂蜜糖。柔软温暖的中高音，笑意从第一个字就能听出来，轻盈连贯。',
    ],
    [
      'xinlingjitang',
      '心灵鸡汤',
      '绵软轻甜',
      3,
      1.02,
      '软萌文静的女孩，甜而轻，仿佛有点怕惊动别人，开头轻轻吸气，语尾细腻柔软，吐字清楚。',
    ],
  ],
};

export const RECAST = ORIGINALS.flatMap(({ name, slot }) => {
  if (name === '青岚')
    return [
      { name, slot, label: '原版', style: '初选原声', reuse: true },
      { name, slot, label: 'A', style: '原声降噪', reuse: true, clean: true },
      {
        name,
        slot,
        label: 'B',
        style: '清爽直率',
        pitch: 0,
        speed: 1.06,
        clean: true,
        acting:
          '清爽率真的短发女孩。保持本来的清澈音色，略带少年气，短句干净果断，语速轻快，认真时明确咬住关键词。',
      },
      {
        name,
        slot,
        label: 'C',
        style: '轻甜带笑',
        pitch: 1,
        speed: 1.03,
        clean: true,
        acting:
          '清爽短发女孩，保留利落的本色，声音轻盈微甜，像微风拂过。先笑着接话，尾音稍稍上扬，认真时笑意轻轻收起。',
      },
    ];
  return presets[name].map(([voice, preset, style, pitch, speed, acting], i) => ({
    name,
    label: i === 0 ? 'A' : 'B',
    voice,
    preset,
    style,
    pitch,
    speed,
    acting,
  }));
});

export function recastPath(v, s, i) {
  if (v.reuse) return originalPath(s, i, v.slot);
  if (v.file) return v.file + '-' + s + '-' + i + '.json';
  return RECAST_DIR + '/' + (v.voice ?? 'qinglan-' + v.label) + '-' + s + '-' + i + '.json';
}

export function* recastRequests(clones, sample, candidates = RECAST, sampleAt = [0, 1]) {
  for (const [s, scene] of SCENES.entries()) {
    for (const [i, [actor, , line, cue]] of scene.turns.entries()) {
      if (actor !== GUEST[s]) {
        yield { path: originalPath(s, i), reuse: true };
        continue;
      }
      for (const v of candidates) {
        if (v.reuse && v.clean) continue; // 复选青岚 A 与原版共用同一份输入。
        if (v.base || v.reuse) {
          yield { path: recastPath(v, s, i), reuse: true };
          continue;
        }
        if (sample && (s !== sampleAt[0] || i !== sampleAt[1])) continue;
        // 柚希 A 在追问时曾把「さん」读成「せん」。只在这句标出数字的读音。
        const thirdSeat =
          v.voice === 'xiaoxue' && s === 2 && i === 3 ? 'サンばんさん' : 'さんばんさん';
        yield {
          path: recastPath(v, s, i),
          voiceId: v.voice ? 'multi_female_' + v.voice + '_v3_uranus_bigtts' : clones[v.slot - 1],
          text:
            (v.voice ? '……' : '') +
            (v.lines ? v.lines[s][i] : line).replaceAll('三番さん', thirdSeat),
          pitch: v.pitch,
          speed: v.speed,
          instruction:
            '用自然的东京标准日语为日系动画游戏中的年轻成年女性配音，和朋友当面玩人狼，贴近话筒的干净棚录人声。' +
            v.acting +
            cue,
        };
      }
    }
  }
}
