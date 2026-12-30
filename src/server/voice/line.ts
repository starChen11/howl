import { DIRECTIONS } from '../character';
import { ROLE_LABELS } from '@shared/terms';
import { characterIdsBySeat } from '../../character-seats';
import type { CharacterId } from '@shared/characters';
import type { SeatId } from '@shared/domain';

import { CAST } from './cast';

export interface VoiceLine {
  seat: SeatId;
  voiceId: CharacterId;
  text: string;
  instruction: string;
}

// 只看发言发生时的阶段和已获准播报的原话。真假身份说同一句话时演法相同。
function actingCue(phase: string, text: string, id: CharacterId): string {
  const { pressure, relaxed } = DIRECTIONS[id];
  if (phase === 'DAY_LAST_WORDS') return '遗言时收起笑意，略有不舍，最后的嘱托轻而坚定。';
  if (phase === 'NIGHT_WOLF_CHAT') return '夜聊时压低音量，像凑近同伴悄声商量，短促清楚。';
  if (phase === 'MONOLOGUE')
    return '心里的独白。收近声音，放轻一点，像忽然冒出一句心里话，清晰实声。';
  if (phase === 'MVP_SPEECH')
    return relaxed + '获奖后面对同桌说感言，带一点藏不住的笑意，轻松亲近，别用主持腔。';
  if (phase === 'POSTMORTEM') {
    const table = '赛后放松自然，像熟人之间聊刚才那一局。';
    if (/认错|我的锅|怪我|对不起|我错|看错|搞错|没想到|大意|抱歉/.test(text))
      return table + '赛后认错，先有点懊恼，再诚恳释然地收声。';
    if (/怎么|为什么|哪一步|[?？]/.test(text))
      return table + pressure + '赛后追问，点出当时的疑惑，尾音等着朋友接话。';
    if (/没说|明明|不怪|不是我|别赖|才没有|甩锅/.test(text))
      return table + pressure + '赛后辩解，急着接话，像在和熟人拌嘴。';
    return table + relaxed;
  }
  if (phase === 'DAY_SHERIFF_FINAL_SPEECH')
    return pressure + '归票时沉着果断，明确强调投票对象，收尾利落。';
  if (
    /我(?:真|才|可|根本|又|明明|压根|都)*(?:不是狼|没说|没投|不可能|是好人|被冤枉|被查杀)|别投我|听我解释|给我发查杀|冤枉/.test(
      text,
    )
  )
    return pressure + '辩解时急着接话，随后稳住声音，轻轻咬重否定和关键理由，不喊。';
  if (
    /(?<!不是|没有|没|非|假|被)查杀|(?:查|验|占)[^。！？]{0,10}(?<!不|没|并非)(?:是狼|为狼|黑)/.test(
      text,
    )
  )
    return pressure + '报查杀时收起笑意，冷静笃定，座号和查验结果各落一个清晰重音。';
  if (/金水|银水|验了|查了/.test(text) || text.includes('我是' + ROLE_LABELS.seer))
    return '亮身份或报查验时平静自信，清楚交代座号和结果。';
  if (/为什么|怎么|凭什么|不对劲|有问题|说不通|怀疑|像狼|可疑|矛盾|[?？]/.test(text))
    return pressure + '质疑时稍稍挑起语尾，在矛盾处停半拍，像在等对方接话。';
  if (phase === 'DAY_PK_SPEECH' || phase === 'DAY_SHERIFF_PK')
    return pressure + '平票对决时有些着急，迅速接话，克制地争取同伴。';
  if (phase === 'DAY_SHERIFF_SPEECH') return relaxed + '竞选时明快自信，真诚地争取大家。';
  if (/投|出局|归票/.test(text)) return '说投票意向时干脆清楚，重音落在选择上。';
  return relaxed + '像朋友间闲聊，轻松接话，句子短而连贯。';
}

export function characterLine(seed: number, seat: SeatId, text: string, phase: string): VoiceLine {
  return castLine(characterIdsBySeat(seed)[seat], seat, text, phase);
}

export function castLine(
  voiceId: CharacterId,
  seat: SeatId,
  text: string,
  phase: string,
): VoiceLine {
  return {
    seat,
    voiceId,
    text,
    instruction: CAST[voiceId].acting + actingCue(phase, text, voiceId),
  };
}
