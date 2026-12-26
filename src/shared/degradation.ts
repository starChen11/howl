import { PHASES, type Phase } from './domain';

/** 发言来源白名单（与事件载荷 `speechSource` 一致）。 */
export const SPEECH_SOURCES = ['speaker', 'system', 'uncertain'] as const;
export type SpeechSource = (typeof SPEECH_SOURCES)[number];

/** 服务端已核实并脱敏的降级原因白名单（RFC-026 §2 / D69）。 */
export const DEGRADATION_REASONS = [
  'timeout',
  'model-error',
  'retry-fallback',
  'chat-timeout-or-error',
  'empty-content',
  'invalid-format',
  'invalid-action',
  'cancelled',
  'unknown',
] as const;
export type DegradationReason = (typeof DEGRADATION_REASONS)[number];

/** 复盘与界面共用的白话原因，绝不透传原始错误或技术诊断。 */
export const DEGRADATION_REASON_LABELS: Readonly<Record<DegradationReason, string>> = {
  timeout: '等待超时',
  'model-error': '服务暂时不可用',
  'retry-fallback': '这个动作不合规则',
  'chat-timeout-or-error': '等待超时或服务暂时不可用',
  'empty-content': '没有收到内容',
  'invalid-format': '回复格式不对',
  'invalid-action': '这个动作不合规则',
  cancelled: '本轮已取消',
  unknown: '原因未知',
};

/** 降级动作类别白名单；缺证据时不从缺少短句推断补票（RFC-010 AC-11）。 */
export const DEGRADATION_ACTIONS = ['speech', 'vote', 'action', 'unknown'] as const;
export type DegradationAction = (typeof DEGRADATION_ACTIONS)[number];

export const DEGRADATION_ACTION_LABELS: Readonly<Record<DegradationAction, string>> = {
  speech: '发言',
  vote: '投票',
  action: '操作',
  unknown: '动作未知',
};

/** 六个公开发言阶段。 */
export const PUBLIC_SPEECH_PHASES: readonly Phase[] = [
  'DAY_SPEECH',
  'DAY_PK_SPEECH',
  'DAY_LAST_WORDS',
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_FINAL_SPEECH',
];

const KNOWN_PHASE_SET: ReadonlySet<string> = new Set(PHASES);
const PUBLIC_SPEECH_PHASE_SET: ReadonlySet<string> = new Set(PUBLIC_SPEECH_PHASES);
const VOTE_PHASE_SET: ReadonlySet<string> = new Set([
  'DAY_VOTE',
  'DAY_VOTE_RUNOFF',
  'DAY_SHERIFF_VOTE',
  'DAY_SHERIFF_RUNOFF',
  'NIGHT_WOLVES',
  'NIGHT_WOLF_RUNOFF',
]);
const ACTION_PHASE_SET: ReadonlySet<string> = new Set([
  'NIGHT_WOLF_CHAT',
  'NIGHT_SEER',
  'NIGHT_WITCH',
  'NIGHT_HUNTER_SHOOT',
  'DAY_HUNTER_SHOOT',
  'DAY_SHERIFF_SIGNUP',
  'DAY_SHERIFF_WITHDRAW',
  'DAY_BADGE_TRANSFER',
  'DAY_SHERIFF_ORDER',
]);
const REASON_SET: ReadonlySet<string> = new Set(DEGRADATION_REASONS);

export function isKnownPhase(value: unknown): value is Phase {
  return typeof value === 'string' && KNOWN_PHASE_SET.has(value);
}

export function isPublicSpeechPhase(value: unknown): value is Phase {
  return typeof value === 'string' && PUBLIC_SPEECH_PHASE_SET.has(value);
}

export function isDegradationReason(value: unknown): value is DegradationReason {
  return typeof value === 'string' && REASON_SET.has(value);
}

export function normalizeDegradationReason(value: unknown): DegradationReason {
  return isDegradationReason(value) ? value : 'unknown';
}

export function degradationReasonLabel(value: unknown): string {
  return DEGRADATION_REASON_LABELS[normalizeDegradationReason(value)];
}

export function degradationActionForPhase(phase: unknown): DegradationAction {
  if (typeof phase !== 'string') return 'unknown';
  if (PUBLIC_SPEECH_PHASE_SET.has(phase)) return 'speech';
  if (VOTE_PHASE_SET.has(phase)) return 'vote';
  if (ACTION_PHASE_SET.has(phase)) return 'action';
  return 'unknown';
}

export interface DegradationCopyInput {
  seat: number;
  action: DegradationAction;
  reason: DegradationReason;
  source?: Extract<SpeechSource, 'system' | 'uncertain'>;
  fallbackText?: string;
}

/** 面向玩家的时间线主文（RFC-010 AC-11 / RFC-026 AC-6）。 */
export function degradationSummaryText(input: DegradationCopyInput): string {
  const { seat, action, reason, source, fallbackText } = input;
  const reasonLabel = DEGRADATION_REASON_LABELS[reason];
  const suffix = fallbackText === undefined ? '' : `（替代发言：${fallbackText}）`;

  if (reason === 'cancelled') {
    const subject =
      action === 'unknown'
        ? `${seat} 号记录（动作未知）`
        : `${seat} 号${DEGRADATION_ACTION_LABELS[action]}记录`;
    return `${subject}：${reasonLabel}，无法推断故障或补位`;
  }
  if (action === 'speech') {
    return source === 'system'
      ? `${seat} 号发言降级：${reasonLabel}，系统代发，未收到本人表态${suffix}`
      : `${seat} 号发言降级：${reasonLabel}，来源存疑，无法核实关联原发言${suffix}`;
  }
  if (action === 'vote') {
    return source === 'uncertain'
      ? `${seat} 号投票降级：${reasonLabel}，记录存在矛盾、来源存疑，系统已按规则补票（默认动作）`
      : `${seat} 号投票降级：${reasonLabel}，系统已按规则补票（默认动作）`;
  }
  if (action === 'action') {
    return source === 'uncertain'
      ? `${seat} 号操作降级：${reasonLabel}，记录存在矛盾、来源存疑，系统已按该阶段合法默认动作补齐`
      : `${seat} 号操作降级：${reasonLabel}，系统已按该阶段合法默认动作补齐`;
  }
  return source === 'uncertain'
    ? `${seat} 号降级（动作未知）：${reasonLabel}，来源存疑，无法核实关联原发言${suffix}`
    : `${seat} 号降级（动作未知）：${reasonLabel}，具体处理方式无法核实`;
}

/** 与时间线主文一致的面向玩家展开说明（RFC-026 AC-6）。 */
export function degradationDetailText(input: DegradationCopyInput): string {
  const { seat, action, reason, source, fallbackText } = input;
  const reasonLabel = DEGRADATION_REASON_LABELS[reason];
  const suffix = fallbackText === undefined ? '' : `（替代发言：${fallbackText}）`;

  if (reason === 'cancelled') {
    return `${seat} 号这轮仅能确认${reasonLabel}，无法据此推断模型故障或系统已补位。`;
  }
  if (action === 'speech') {
    return source === 'system'
      ? `${seat} 号这轮发言降级（${reasonLabel}），系统已用短句代发，未收到本人表态，这段话不能当作本人原话或决策理由${suffix}。`
      : `${seat} 号这轮发言降级（${reasonLabel}），原发言关联缺失或矛盾，来源存疑，不能当作本人原话或决策理由${suffix}。`;
  }
  if (action === 'vote') {
    return source === 'uncertain'
      ? `${seat} 号这轮投票降级（${reasonLabel}），原记录存在矛盾且来源存疑；投票按该阶段规则补票（默认动作），不构成个人投票动机。`
      : `${seat} 号这轮投票降级（${reasonLabel}），系统已按该阶段规则补票（默认动作），不构成个人投票动机。`;
  }
  if (action === 'action') {
    return source === 'uncertain'
      ? `${seat} 号这轮操作降级（${reasonLabel}），原记录存在矛盾且来源存疑；系统已按该阶段合法默认动作继续对局，不构成个人决策动机。`
      : `${seat} 号这轮操作降级（${reasonLabel}），系统已按该阶段合法默认动作继续对局，不构成个人决策动机。`;
  }
  return source === 'uncertain'
    ? `${seat} 号该轮发生降级（${reasonLabel}），原记录缺少有效阶段，动作未知且来源存疑，无法核实关联原发言${suffix}。`
    : `${seat} 号该轮发生降级（${reasonLabel}），原记录缺少阶段信息，动作未知，具体处理方式无法核实。`;
}
