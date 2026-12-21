import type { Claim } from './events';
import type { AiMode } from './api';

/**
 * 复盘快照的共享契约（RFC-014 §2.1）。
 *
 * 服务端生成、客户端渲染；同一个类型，避免两边字段错位。
 */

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
