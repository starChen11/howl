import type { Claim } from '@shared/events';
import { personaOf } from '@engine/personas';

const TONE_DIRECTION: Record<string, string> = {
  upbeat: '语气轻快一点，句子之间有短暂上扬',
  aggressive: '语气笃定、重音明显，句尾收得干脆',
  assertive: '语气笃定、重音明显，句尾收得干脆',
  calm: '语气平稳，语速中等，吐字清楚',
  plain: '像平时讲话一样自然，不要播音腔',
  analytical: '语气冷静、咬字清楚，停顿短而稳',
  sarcastic: '语气带一点笑意和轻挑，重音落在关键判断上',
  hesitant: '语气略显迟疑，说话中有短停顿，尾音轻一点',
};

const PHASE_DIRECTION: Record<string, string> = {
  DAY_SHERIFF_SPEECH: '竞选发言：自信、清楚，像在争取在场的人',
  DAY_SHERIFF_PK: '竞选 PK：认真、有来有回，带着被挑战的紧绷',
  DAY_SHERIFF_FINAL_SPEECH: '警长归票：沉稳有分量，最后一句放慢',
  DAY_SPEECH: '白天发言：自然陈述，不急着喊，重点处略加重',
  DAY_PK_SPEECH: '平票 PK：更直接、更着急，但保持克制',
  DAY_LAST_WORDS: '遗言：语速放慢、声音略低，留有余味',
  NIGHT_WOLF_CHAT: '狼队夜聊：压低声音、短句、像私下商量',
  DAY_SHERIFF_SIGNUP: '上警表态：干脆清楚，别拖沓',
  DAY_SHERIFF_WITHDRAW: '退水表态：平静说明，不抢戏',
  DAY_BADGE_TRANSFER: '交警徽：郑重、简短，有托付感',
  DAY_SHERIFF_ORDER: '定发言顺序：清楚、有主持感',
  POSTMORTEM: '赛后拷问：放松自然，像私下聊天，语速平和，不端着',
};

export interface VoiceDirectionInput {
  personaId: string;
  phase: string;
  claim?: Claim;
}

/**
 * 「人格 + 当场语境」→ 给 TTS 的中文演绎指令。
 *
 * 只使用该发言者自己的结构化 claim 与当轮 phase；不读其他席位的私密思考。
 */
export function voiceDirection(input: VoiceDirectionInput): string {
  const persona = personaOf(input.personaId);
  const tone = TONE_DIRECTION[persona.tone] ?? TONE_DIRECTION['plain'];
  const phase = PHASE_DIRECTION[input.phase] ?? '自然说话，音量适中';
  const parts = [tone, phase];
  const claim = input.claim;
  if (claim?.checks?.some((check) => check.result === 'wolf')) {
    parts.push('报查杀时放慢一点，把号码说清楚');
  }
  if (claim?.role !== undefined) {
    parts.push('跳身份时语气认真、笃定');
  }
  if ((claim?.accuses?.length ?? 0) > 0) {
    parts.push('指认时态度明确，但别吼叫');
  }
  if (persona.verbosity === 1) parts.push('句子短，少停顿');
  if (persona.verbosity === 3) parts.push('可以多说半句，但不要拖长音');
  return `${persona.label}：${parts.join('；')}。`;
}
