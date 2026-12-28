import type { CharacterId } from '@shared/characters';

interface VoiceProfile {
  readonly voiceId: string;
  readonly pitch: number;
  readonly speed: number;
  readonly acting: string;
}

const table = '用自然的东京标准日语，像和朋友当面玩人狼游戏一样接话。';
const studio =
  '用自然的东京标准日语为日系动画游戏中的年轻成年女性配音，和朋友当面玩人狼，贴近话筒的干净棚录人声。';

// 九人合录日语版的定稿参数。桃奈取本地配置第一槽，其他八位使用各自的原生音色。
export const CAST: Readonly<Record<CharacterId, VoiceProfile>> = {
  // 桃奈 T3
  'char-01': {
    voiceId: 'vpack-01',
    pitch: 2,
    speed: 1.02,
    acting:
      table +
      '日系动画游戏的活泼可爱配音。开头惊讶，语调跳跃明显，语气词带表情，轻快有弹性，嘴角带笑，避免尖叫。',
  },
  // 星璃 X2
  'char-02': {
    voiceId: 'multi_female_tuanzi_v3_uranus_bigtts',
    pitch: 2,
    speed: 1.12,
    acting:
      studio +
      '声音清透的文静少女，靠近朋友轻声分享一个刚发现的小秘密，带一点气声。起句有轻巧的惊喜，笑着顺势连起来说完，收尾柔和短促。',
  },
  // 柚希 V1
  'char-03': {
    voiceId: 'multi_female_xiaoxue_v3_uranus_bigtts',
    pitch: 1,
    speed: 1.09,
    acting:
      studio +
      '活泼的运动系女孩，像刚赢了一局，迫不及待要开口。明亮清脆的甜嗓，短音有弹性，笑着一口气说完。',
  },
  // 薄荷 M3
  'char-04': {
    voiceId: 'multi_female_huoliyingxiao_nv_v3_uranus_bigtts',
    pitch: 2,
    speed: 1.02,
    acting:
      studio +
      '戴着圆框眼镜，平时斯文，一聊推理眼睛就亮了起来。清甜有灵气，像忽然发现一个细节，前几个字轻轻带过，只强调一处关键线索，后面顺势一口气说完，笑着等对方回答。',
  },
  // 雪音 Y2
  'char-05': {
    voiceId: 'multi_female_wenrouxiaoya_v3_uranus_bigtts',
    pitch: 0,
    speed: 1,
    acting: table + '清冷柔甜。',
  },
  // 绯樱 B
  'char-06': {
    voiceId: 'multi_female_qiaopinv_v3_uranus_bigtts',
    pitch: 2,
    speed: 1.05,
    acting:
      studio +
      '自信又有点傲娇的红发女孩，甜亮有棱角，像在和对手较劲。反问有小小的挑衅，嘴硬但藏不住笑，结尾利落。',
  },
  // 铃兰 B1
  'char-07': {
    voiceId: 'multi_female_xinlingjitang_v3_uranus_bigtts',
    pitch: 2,
    speed: 0.99,
    acting:
      studio +
      '温婉的邻家女孩，音色圆润绵软，带着安抚人的笑意。用轻柔但扎实的本音说话，字与字连起来，像递给朋友一杯热牛奶。',
  },
  // 堇雾 C
  'char-08': {
    voiceId: 'multi_female_wenroushunv_v3_uranus_bigtts',
    pitch: 2,
    speed: 0.98,
    acting:
      studio +
      '带着柔软娇甜的气声，像凑近朋友耳边分享小秘密，声音轻而清透，连贯地小声说，语尾轻柔地滑下，吐字仍然清晰。',
  },
  // 青岚 C3
  'char-09': {
    voiceId: 'multi_female_liuchangnv_v3_uranus_bigtts',
    pitch: 1,
    speed: 1.02,
    acting:
      studio +
      '清爽短发女孩，保留利落的本色，声音轻盈微甜，像微风拂过。先笑着接话，尾音稍稍上扬，认真时笑意轻轻收起。中音区清亮，带一点爽朗的少年气。自然实声，吐字干净，笑意轻微。',
  },
};

export function voiceProfile(id: string): VoiceProfile | undefined {
  return Object.hasOwn(CAST, id) ? CAST[id as CharacterId] : undefined;
}
