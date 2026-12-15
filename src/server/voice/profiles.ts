import { personaOf } from '@engine/personas';

/**
 * CR-022 / RFC-027：AI 人设的固定声线档案。
 *
 * 声线跟人格走（不是跟身份走）：整局同一个 AI 的人格不变，因此声音也不会变。
 * 正式接入 TTS sidecar 时，这里的 description 会交给声音设计/参考声线使用。
 */
export interface VoiceProfile {
  id: string;
  label: string;
  description: string;
}

const PROFILES: Record<string, VoiceProfile> = {
  blunt: {
    id: 'voice-blunt',
    label: '低沉直接的男声',
    description: '成年男声，偏低沉、吐字干脆，语速略快，不拖泥带水',
  },
  careful: {
    id: 'voice-careful',
    label: '温和从容的女声',
    description: '温和、清楚的女声，语速偏慢，说话前有克制的小停顿',
  },
  smirk: {
    id: 'voice-smirk',
    label: '轻佻带笑的男声',
    description: '年轻男声，音色略亮，带一点笑意和鼻音，语调有起伏',
  },
  plain: {
    id: 'voice-plain',
    label: '自然朴实的声线',
    description: '自然的中性年轻声线，普通音量，不刻意表演',
  },
  pushy: {
    id: 'voice-pushy',
    label: '洪亮有压迫感的男声',
    description: '声线厚实、音量偏大，重音明显，带一点压场感',
  },
  doubtful: {
    id: 'voice-doubtful',
    label: '试探不安的年轻女声',
    description: '偏轻的年轻女声，尾音略带迟疑，语速时快时慢',
  },
  calm: {
    id: 'voice-calm',
    label: '沉稳清晰的声线',
    description: '沉稳、距离感清楚的中性声线，语速稳定，咬字分明',
  },
  quiet: {
    id: 'voice-quiet',
    label: '低调轻气的青年声',
    description: '略轻带气声的青年声线，音量偏低，句子短而慢',
  },
  chatty: {
    id: 'voice-chatty',
    label: '轻快絮叨的女声',
    description: '轻快的年轻女声，语速偏快，语调起伏多，像在碎碎念',
  },
  sharp: {
    id: 'voice-sharp',
    label: '清脆锐利的女声',
    description: '清晰锐利的成年女声，咬字利落，句尾干脆',
  },
  wry: {
    id: 'voice-wry',
    label: '松弛带笑的男声',
    description: '松弛的年轻男声，语气带点自嘲的笑意，语速中等',
  },
  measured: {
    id: 'voice-measured',
    label: '厚实缓慢的男声',
    description: '厚实的成年男声，语速慢，停顿多，有分量感',
  },
};

export const VOICE_PROFILES: readonly VoiceProfile[] = Object.values(PROFILES);

/** 未知人格是数据错误：抛错，不用默认声线悄悄糊过去。 */
export function voiceProfileForPersona(personaId: string): VoiceProfile {
  personaOf(personaId); // 未知人格由引擎的单一真相抛错
  const profile = PROFILES[personaId];
  if (profile === undefined) throw new Error(`人格 ${personaId} 没有声线档案`);
  return profile;
}
