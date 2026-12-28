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
function actingCue(phase: string, text: string): string {
  if (phase === 'DAY_LAST_WORDS') return '遗言时收起笑意，略有不舍，最后的嘱托轻而坚定。';
  if (phase === 'NIGHT_WOLF_CHAT') return '夜聊时压低音量，像凑近同伴悄声商量，短促清楚。';
  if (phase === 'POSTMORTEM') return '赛后放松自然，带着熟人间的打趣，问句轻轻上扬。';
  if (phase === 'DAY_SHERIFF_FINAL_SPEECH') return '归票时沉着果断，明确强调投票对象，收尾利落。';
  if (
    /我(?:真|才|可|根本|又|明明|压根|都)*(?:不是狼|没说|没投|不可能|是好人|被冤枉|被查杀)|别投我|听我解释|给我发查杀|冤枉/.test(
      text,
    )
  )
    return '辩解时急着接话，随后稳住声音，轻轻咬重否定和关键理由，不喊。';
  if (
    /(?<!不是|没有|没|非|假|被)查杀|(?:查|验|占)[^。！？]{0,10}(?<!不|没|并非)(?:是狼|为狼|黑)/.test(
      text,
    )
  )
    return '报查杀时收起笑意，冷静笃定，座号和查验结果各落一个清晰重音。';
  if (/金水|银水|验了|查了/.test(text) || text.includes('我是' + ROLE_LABELS.seer))
    return '亮身份或报查验时平静自信，清楚交代座号和结果。';
  if (/为什么|怎么|凭什么|不对劲|有问题|说不通|怀疑|像狼|可疑|矛盾|[?？]/.test(text))
    return '质疑时稍稍挑起语尾，在矛盾处停半拍，像在等对方接话。';
  if (phase === 'DAY_PK_SPEECH' || phase === 'DAY_SHERIFF_PK')
    return '平票对决时有些着急，迅速接话，克制地争取同伴。';
  if (phase === 'DAY_SHERIFF_SPEECH') return '竞选时明快自信，真诚地争取大家。';
  if (/投|出局|归票/.test(text)) return '说投票意向时干脆清楚，重音落在选择上。';
  return '像朋友间闲聊，轻松接话，句子短而连贯。';
}

export function characterLine(seed: number, seat: SeatId, text: string, phase: string): VoiceLine {
  const voiceId = characterIdsBySeat(seed)[seat];
  return { seat, voiceId, text, instruction: CAST[voiceId].acting + actingCue(phase, text) };
}
