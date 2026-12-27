import { SEAT_IDS, type Phase } from './domain';
import type { Claim } from './events';
import type { AiMode } from './api';
import type { DegradationAction, DegradationReason, SpeechSource } from './degradation';

/**
 * 复盘快照的共享契约（RFC-014 §2.1）。
 *
 * 服务端生成、客户端渲染；同一个类型，避免两边字段错位。
 */

/** 复盘时间线上的结构化降级说明（RFC-010 AC-11 / RFC-026 AC-6）。不含技术诊断字段。 */
export interface ReplayDegradation {
  seat: number;
  action: DegradationAction;
  reason: DegradationReason;
  reasonLabel: string;
  /** 仅发言代发或记录存在矛盾、缺失时提供。 */
  source?: Extract<SpeechSource, 'system' | 'uncertain'>;
  /** 经同局原事件核实的原发言事件序号；未核实或非发言动作不填。 */
  speechSeq?: number;
  /** 经记录的替代短句；非短句代发不填。 */
  fallbackText?: string;
  /** 已知的原动作阶段；缺省或非法阶段不填。 */
  phase?: Phase;
  /** 与时间线正文一致的面向玩家白话展开说明。 */
  detail: string;
}

/** 仅用于终局回看的原始事件证据。旧快照没有这些引用。 */
export interface ReplayVote {
  seat: number;
  target: number | 'abstain';
  halfVotes?: number;
  thoughtSeq?: number;
}

export type ReplayEvidence =
  | { kind: 'speech'; seat: number; text: string; thoughtSeq?: number }
  | { kind: 'ballot'; votes: ReplayVote[]; sheriffSeat?: number | null; opensPk?: true }
  | { kind: 'exile'; seat: number; ballotSeq?: number }
  | { kind: 'end' };

export interface TimelineEntry {
  seq: number;
  day: number;
  phase: string;
  text: string;
  /** 发言条目的可信来源；旧快照可缺省。 */
  speechSource?: SpeechSource;
  /** 系统代发原发言关联到的本局降级记录序号（可选）。 */
  degradedSeq?: number;
  /** 降级条目的结构化归因与展开说明；旧快照可缺省。 */
  degradation?: ReplayDegradation;
  evidence?: ReplayEvidence;
}

export interface ReplaySeat {
  seat: number;
  role: string;
  roleLabel: string;
  personaId: string | null;
  personaLabel: string | null;
  alive: boolean;
}

export interface ThoughtEntry {
  seq: number;
  seat: number;
  kind: 'speech' | 'vote' | 'night-action';
  reason: string;
  claim?: Claim | undefined;
  chose: string;
}

export interface ReplaySnapshot {
  gameId: string;
  seed: number;
  finishedAt: number;
  result: 'wolf' | 'good';
  winCondition: string;
  /** 本局开局的 AI 模式；已释放局重开时用它，旧快照可能没有。 */
  aiMode?: AiMode;
  /** 本局玩家座位；已释放局也要能直接进入同一套复盘 / 赛后拷问入口。 */
  playerSeat?: number;
  timeline: TimelineEntry[];
  seats: ReplaySeat[];
  thoughts: ThoughtEntry[];
  degraded: number[];
  usage?: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
  };
}

/** 原话结算允许的直接转场。终局生成引用和读取旧记录使用同一组边界。 */
export const SPEECH_EXITS: Readonly<Partial<Record<Phase, readonly Phase[]>>> = {
  DAY_SPEECH: ['DAY_SHERIFF_FINAL_SPEECH', 'DAY_VOTE'],
  DAY_SHERIFF_FINAL_SPEECH: ['DAY_VOTE'],
  DAY_PK_SPEECH: ['DAY_VOTE_RUNOFF'],
  DAY_SHERIFF_SPEECH: ['DAY_SHERIFF_WITHDRAW'],
  DAY_SHERIFF_PK: ['DAY_SHERIFF_RUNOFF'],
  DAY_LAST_WORDS: [
    'NIGHT_HUNTER_SHOOT',
    'DAY_HUNTER_SHOOT',
    'DAY_BADGE_TRANSFER',
    'DAY_SHERIFF_ORDER',
    'DAY_SPEECH',
    'NIGHT_WOLF_CHAT',
  ],
};

/** 只有来源、阶段、席位与整行正文都一致，才能引用原话。 */
export function originalSpeech(row: TimelineEntry) {
  const e = row.evidence;
  if (
    row.speechSource !== 'speaker' ||
    row.degradedSeq !== undefined ||
    row.degradation !== undefined ||
    e?.kind !== 'speech' ||
    !SEAT_IDS.some((id) => id === e.seat) ||
    !e.text.trim() ||
    !Object.hasOwn(SPEECH_EXITS, row.phase)
  )
    return;
  // 清洗后仍要求原序号处的席位和正文相符；不按相同的句子去另一席或另一轮找作者。
  const title =
    row.phase === 'DAY_LAST_WORDS'
      ? '遗言'
      : row.phase === 'DAY_SHERIFF_SPEECH' || row.phase === 'DAY_SHERIFF_PK'
        ? '竞选发言'
        : '发言';
  if (row.text !== e.seat + ' 号' + title + '：' + e.text) return;
  return e;
}
