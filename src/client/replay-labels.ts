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
  DEGRADED: '发言降级',
};

export function eventTypeLabel(type: string): string {
  return EVENT_LABELS[type] ?? '其他事件';
}

/** 旧数据可能把方向存成英文枚举；展示前统一变成中文。 */
export function localizeChoiceText(text: string): string {
  return text.replaceAll('counterclockwise', '逆时针').replaceAll('clockwise', '顺时针');
}
