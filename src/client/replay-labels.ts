import {
  degradationActionForPhase,
  degradationSummaryText,
  isKnownPhase,
  normalizeDegradationReason,
  type SpeechSource,
} from '@shared/degradation';
import { ROLE_LABELS } from '@shared/terms';

/** 复盘视角里事件类型的玩家语言标签；绝不把内部枚举直接展示给玩家。 */
const EVENT_LABELS: Record<string, string> = {
  GAME_STARTED: '身份分配完成',
  REJECTED: '动作被拒绝',
  WOLF_KILL_CHOSEN: '狼队刀口确定',
  WOLF_VOTE_CAST: '狼队投票',
  WOLF_VOTE_CONFIRMED: '狼队投票确认',
  WOLF_VOTE_REVEALED: '狼队票型公开',
  SEER_CHECKED: `${ROLE_LABELS.seer}查验`,
  WITCH_POTION_USED: `${ROLE_LABELS.witch}用药`,
  PLAYER_DIED: '玩家出局',
  HUNTER_SHOOT: `${ROLE_LABELS.hunter}开枪`,
  DAY_STARTED: '天亮了',
  NIGHT_STARTED: '天黑请闭眼',
  SPEECH: '发言',
  SPEECH_SKIPPED: '跳过发言',
  VOTE_CAST: '投票',
  VOTE_REVEALED: '投票唱票',
  WOLF_CHAT_POSTED: '狼队聊天',
  WOLF_READY_MARKED: `${ROLE_LABELS.wolf}准备完成`,
  SELF_EXPOSE: `${ROLE_LABELS.wolf}自曝`,
  SHERIFF_ELECTION_STARTED: '警长竞选开始',
  SHERIFF_SIGNUP: '上警表态',
  SHERIFF_CANDIDATES: '警长候选人公布',
  SHERIFF_SPEECH: '竞选发言',
  SHERIFF_SPEECH_SKIPPED: '跳过竞选发言',
  SHERIFF_WITHDRAWN: '退水',
  SHERIFF_VOTE_CAST: '警长投票',
  SHERIFF_VOTE_REVEALED: '警长唱票',
  SHERIFF_ELECTED: '警长当选',
  SHERIFF_ELECTION_FAILED: '警长竞选失败',
  BADGE_TRANSFERRED: '警徽移交',
  BADGE_DESTROYED: '警徽撕毁',
  SHERIFF_ORDER_CHOSEN: '发言顺序确定',
  LAST_WORDS_STARTED: '遗言开始',
  LAST_WORDS: '遗言',
  LAST_WORDS_SKIPPED: '跳过遗言',
  PHASE_CHANGED: '阶段推进',
  AI_THOUGHT: '推理记录',
  GAME_ENDED: '对局结束',
  DEGRADED: '模型降级',
};

export function eventTypeLabel(type: string): string {
  return EVENT_LABELS[type] ?? '其他事件';
}

/** 旧数据可能把方向存成英文枚举；展示前统一变成中文。 */
export function localizeChoiceText(text: string): string {
  return text.replaceAll('counterclockwise', '逆时针').replaceAll('clockwise', '顺时针');
}

/** 把视角投影里单条事件格式化为易读中文正文（无 payload 细节时保留纯事件标签）。 */
export function formatPerspectiveEvent(event: {
  seq: number;
  type: string;
  payload: unknown;
}): string {
  const label = eventTypeLabel(event.type);
  const payload =
    typeof event.payload === 'object' && event.payload !== null
      ? (event.payload as Record<string, unknown>)
      : {};

  switch (event.type) {
    case 'SPEECH':
    case 'SHERIFF_SPEECH':
    case 'LAST_WORDS': {
      const seat = payload['seat'];
      const text = payload['text'];
      if (typeof seat === 'number' && typeof text === 'string' && text.trim() !== '') {
        const source = payload['speechSource'];
        if (source === 'system') {
          return `系统代发（${seat} 号本轮${label}，未收到本人表态）：${text}`;
        }
        if (source === 'uncertain') {
          return `${label} · ${seat} 号（来源存疑）：${text}`;
        }
        return `${label} · ${seat} 号：${text}`;
      }
      return label;
    }
    case 'WOLF_CHAT_POSTED': {
      const seat = payload['seat'];
      const text = payload['text'];
      if (typeof seat === 'number' && typeof text === 'string' && text.trim() !== '') {
        return `${label} · ${seat} 号：${text}`;
      }
      return label;
    }
    case 'SPEECH_SKIPPED':
    case 'SHERIFF_SPEECH_SKIPPED':
    case 'LAST_WORDS_SKIPPED': {
      const seat = payload['seat'];
      if (typeof seat === 'number') return `${label} · ${seat} 号`;
      return label;
    }
    case 'SEER_CHECKED': {
      const target = payload['target'];
      const result = payload['result'];
      if (typeof target === 'number') {
        return `${label} · ${target} 号是${result === 'wolf' ? ROLE_LABELS.wolf : '好人'}`;
      }
      return label;
    }
    case 'WITCH_POTION_USED': {
      const potion = payload['potion'] === 'heal' ? '解药' : '毒药';
      const target = payload['target'];
      if (typeof target === 'number') return `${label} · ${potion} → ${target} 号`;
      return label;
    }
    case 'VOTE_CAST':
    case 'SHERIFF_VOTE_CAST':
    case 'WOLF_VOTE_CAST': {
      const seat = payload['seat'];
      const target = payload['target'];
      if (typeof seat === 'number' && (typeof target === 'number' || target === 'abstain')) {
        return `${label} · ${seat} 号${target === 'abstain' ? '弃权' : `投 ${target} 号`}`;
      }
      return label;
    }
    case 'DAY_STARTED': {
      const day = payload['day'];
      const died = Array.isArray(payload['diedLastNight']) ? payload['diedLastNight'] : null;
      if (typeof day === 'number' && died !== null) {
        return died.length === 0
          ? `${label} · 第 ${day} 天平安夜`
          : `${label} · 第 ${day} 天 ${died.join('、')} 号出局`;
      }
      return label;
    }
    case 'PLAYER_DIED':
    case 'SHERIFF_ELECTED':
    case 'SELF_EXPOSE': {
      const seat = payload['seat'];
      if (typeof seat === 'number') return `${label} · ${seat} 号`;
      return label;
    }
    case 'DEGRADED': {
      const seat = payload['seat'];
      if (typeof seat !== 'number' || !Number.isInteger(seat) || seat < 1 || seat > 9) {
        return label;
      }
      const phase = isKnownPhase(payload['phase']) ? payload['phase'] : undefined;
      const action = degradationActionForPhase(phase);
      const reason = normalizeDegradationReason(payload['reason']);
      const rawSpeechSeq = payload['speechSeq'];
      const hasSpeechSeq =
        typeof rawSpeechSeq === 'number' &&
        Number.isInteger(rawSpeechSeq) &&
        rawSpeechSeq > 0 &&
        // 来自服务端投影的已核实关联可能是旧版先报错、紧跟一条代发。
        (rawSpeechSeq < event.seq || rawSpeechSeq === event.seq + 1);
      const rawFallback =
        typeof payload['fallbackText'] === 'string' && payload['fallbackText'].trim() !== ''
          ? payload['fallbackText']
          : undefined;
      const source: Extract<SpeechSource, 'system' | 'uncertain'> | undefined =
        action === 'speech'
          ? hasSpeechSeq
            ? 'system'
            : 'uncertain'
          : rawSpeechSeq !== undefined || rawFallback !== undefined
            ? 'uncertain'
            : undefined;
      const fallbackText =
        action === 'speech' || (action === 'unknown' && source === 'uncertain')
          ? rawFallback
          : undefined;
      return degradationSummaryText({
        seat,
        action,
        reason,
        ...(source === undefined ? {} : { source }),
        ...(fallbackText === undefined ? {} : { fallbackText }),
      });
    }
    default:
      return label;
  }
}
