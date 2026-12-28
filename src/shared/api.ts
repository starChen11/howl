import { LocalSelectionSchema } from './local-ai';
import { z } from 'zod';

import { SEAT_IDS, WIN_MODES } from './domain';
import { ActionSchema } from './schemas';

/**
 * HTTP 接口的请求与响应类型（RFC-008 §2.2）。
 *
 * 两端共用同一份（API-1）：服务端用它校验入参，客户端用它推导类型。**不要**在客户端
 * 另写一份结构，那会在改字段时悄悄错开。
 */

export const seatIdNum = z.number().int().min(1).max(9);

export const AI_MODES = ['model', 'scripted'] as const;
export type AiMode = (typeof AI_MODES)[number];

/** 开局前给玩家看的 AI 模式说明；不含任何密钥，只给模型名与可用性。 */
export interface AiModesResponse {
  localAvailable?: boolean;
  defaultMode: AiMode;
  model: string;
  modelAvailable: boolean;
  /** 不可用时给玩家看的原因；可用时不带。 */
  unavailableReason?: string;
}

/** `POST /api/games` */
export const CreateGameBodySchema = z.object({
  mode: z.enum(WIN_MODES),
  playerSeat: z.literal(SEAT_IDS).optional(),
  seed: z.number().int().optional(),
  /** 真实大模型对战或离线演示；旧客户端省略时由服务端按可用性给默认。 */
  aiMode: z.enum(AI_MODES).optional(),
  local: LocalSelectionSchema.optional(),
});
export type CreateGameBody = z.infer<typeof CreateGameBodySchema>;

export interface CreateGameResponse {
  gameId: string;
  seed: number;
  playerSeat: number;
  version: number;
}

export interface GameSummary {
  gameId: string;
  status: 'active' | 'finished' | 'abandoned';
  createdAt: number;
  finishedAt?: number;
}

export interface SessionResponse {
  sessionId: string;
  /** 一对多的落点（ARCH-10）：同一会话可以有很多局。 */
  games: GameSummary[];
}

/** `GET /api/games/:id?pending=...` 的查询参数。 */
export const PendingQuerySchema = z.object({
  // RFC-022 新增的警长决策点也走同一条查询参数；旧客户端只传旧值，不受影响。
  pending: z
    .enum([
      'speak',
      'kill',
      'check',
      'witch',
      'vote',
      'shoot',
      'chat',
      'sheriff-signup',
      'sheriff-speech',
      'sheriff-withdraw',
      'sheriff-vote',
      'sheriff-pk',
      'sheriff-runoff',
      'badge-transfer',
      'sheriff-order',
      'sheriff-final-speech',
    ])
    .optional(),
});

/** `POST /api/games/:id/actions` */
export const SubmitActionBodySchema = z.object({
  action: ActionSchema,
  expectedVersion: z.number().int().min(0),
});
export type SubmitActionBody = z.infer<typeof SubmitActionBodySchema>;

export const VoiceStatusSchema = z.enum(['playing', 'played', 'off']);
export type VoiceStatus = z.infer<typeof VoiceStatusSchema>;

/** `POST /api/games/:id/voice` */
export const VoiceStatusBodySchema = z.object({
  status: VoiceStatusSchema,
  seq: z.number().int().min(0).default(0),
});
export type VoiceStatusBody = z.infer<typeof VoiceStatusBodySchema>;

/** `POST /api/games/:id/turn` */
export const TurnStatusSchema = z.enum(['ready', 'blocked']);
export type TurnStatus = z.infer<typeof TurnStatusSchema>;
export const TurnStatusBodySchema = z.object({
  status: TurnStatusSchema,
});
export type TurnStatusBody = z.infer<typeof TurnStatusBodySchema>;

/** 错误码：调用方据此区分「重试」与「版本冲突」。 */
export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'GAME_NOT_FOUND'
  | 'GAME_EXPIRED'
  | 'ALREADY_APPLIED'
  | 'VERSION_MISMATCH'
  | 'NOT_YOUR_SEAT'
  | 'NOT_FINISHED'
  | 'NOT_IMPLEMENTED'
  | 'TRUTH_LOCKED'
  | 'LEGACY_ACTION_DISABLED';

export interface ApiError {
  error: ApiErrorCode;
  message: string;
  /** 冲突时返回服务端当前版本，调用方据此重放。 */
  version?: number;
  /** 校验失败时的结构化错误列表。 */
  issues?: string[];
}
