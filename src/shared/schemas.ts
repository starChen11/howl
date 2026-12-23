import { z } from 'zod';

import { ROLES, SEAT_IDS } from './domain';
import {
  actionTypeSchema,
  deathCauseSchema,
  lastWordsModeSchema,
  phaseSchema,
  seatIdSchema,
  sheriffElectionFailureReasonSchema,
  sheriffVoteRoundSchema,
  speechDirectionSchema,
  winModeSchema,
} from './action-schemas';

export * from './action-schemas';

/**
 * 事件 payload 的 schema：**由拥有该事件的 RFC 追加**（C-10 的归属规则）。
 *
 * RFC-002 拥有 `GAME_STARTED` 与 `REJECTED`；`DAY_STARTED` / `SPEECH` / `SPEECH_SKIPPED` /
 * `VOTE_CAST` / `VOTE_REVEALED` 归 RFC-004，其余由各自的 RFC 加。
 */
export const GameStartedPayloadSchema = z.object({
  seed: z.number().int(),
  mode: winModeSchema,
  playerSeat: seatIdSchema,
  roles: z.array(z.enum(ROLES)).length(SEAT_IDS.length),
  personas: z.array(z.string().nullable()).length(SEAT_IDS.length),
});

export const RejectedPayloadSchema = z.object({
  actionType: actionTypeSchema,
  code: z.string().min(1),
  message: z.string(),
});

/**
 * RFC-003 接管的事件 payload（§2.4 的三个私有事件 + 死亡 / 开枪 / 相位推进 / 终局）。
 *
 * `GAME_ENDED` 的归属说明：它**第一次由 RFC-003 产出**（夜间结算后即可能终局），所以 schema
 * 定义在这里；RFC-004 的白天胜负判定复用同一份，不再另写。
 */
export const WolfKillChosenPayloadSchema = z.object({ target: seatIdSchema });

export const SeerCheckedPayloadSchema = z.object({
  target: seatIdSchema,
  result: z.enum(['wolf', 'not-wolf']),
});

export const WitchPotionUsedPayloadSchema = z.object({
  potion: z.enum(['heal', 'poison']),
  target: seatIdSchema,
});

export const PlayerDiedPayloadSchema = z.object({
  seat: seatIdSchema,
  cause: deathCauseSchema,
});

export const HunterShootPayloadSchema = z.object({
  seat: seatIdSchema,
  target: seatIdSchema.nullable(),
});

export const PhaseChangedPayloadSchema = z.object({
  from: phaseSchema,
  to: phaseSchema,
});

/** RFC-004 拥有的四个事件 payload。 */
export const SpeechPayloadSchema = z.object({
  seat: seatIdSchema,
  text: z.string(),
  speechSource: z.enum(['speaker', 'system', 'uncertain']).optional(),
});

export const SpeechSkippedPayloadSchema = z.object({ seat: seatIdSchema });

export const VoteCastPayloadSchema = z.object({
  seat: seatIdSchema,
  target: seatIdSchema.or(z.literal('abstain')),
});

/** 折算票（RFC-022 §13.4）：每一位投票者的原始目标与半票权重。 */
export const CountedVoteSchema = z.object({
  seat: seatIdSchema,
  target: seatIdSchema.or(z.literal('abstain')),
  halfVotes: z.number().int().nonnegative(),
});

export const VoteRevealedPayloadSchema = z.object({
  votes: z.array(z.object({ seat: seatIdSchema, target: seatIdSchema.or(z.literal('abstain')) })),
  // RFC-022 扩展：旧对局的事件流里没有这两个字段。
  countedVotes: z.array(CountedVoteSchema).optional(),
  sheriffSeat: seatIdSchema.nullable().optional(),
});

export const WolfChatPostedPayloadSchema = z.object({
  seat: seatIdSchema,
  text: z.string(),
  round: z.literal('night-chat'),
});

export const SelfExposePayloadSchema = z.object({ seat: seatIdSchema });

/* ---- RFC-022 · 警长竞选与警徽的事件 payload ---- */

export const SheriffElectionStartedPayloadSchema = z.object({
  day: z.number().int().min(1),
});

export const SheriffSignupPayloadSchema = z.object({
  seat: seatIdSchema,
  run: z.boolean(),
});

export const SheriffCandidatesPayloadSchema = z.object({
  candidates: z.array(seatIdSchema),
});

export const SheriffSpeechPayloadSchema = SpeechPayloadSchema;

export const SheriffSpeechSkippedPayloadSchema = z.object({ seat: seatIdSchema });

export const SheriffWithdrawnPayloadSchema = z.object({
  seat: seatIdSchema,
  withdraw: z.boolean(),
});

export const SheriffVoteCastPayloadSchema = z.object({
  seat: seatIdSchema,
  target: seatIdSchema.or(z.literal('abstain')),
});

export const SheriffVoteRevealedPayloadSchema = z.object({
  votes: z.array(z.object({ seat: seatIdSchema, target: seatIdSchema.or(z.literal('abstain')) })),
  round: sheriffVoteRoundSchema,
  tied: z.array(seatIdSchema).optional(),
});

export const SheriffElectedPayloadSchema = z.object({ seat: seatIdSchema });

export const SheriffElectionFailedPayloadSchema = z.object({
  reason: sheriffElectionFailureReasonSchema,
});

export const BadgeTransferredPayloadSchema = z.object({
  from: seatIdSchema,
  to: seatIdSchema,
});

export const BadgeDestroyedPayloadSchema = z.object({ seat: seatIdSchema });

export const SheriffOrderChosenPayloadSchema = z.object({
  startSeat: seatIdSchema,
  direction: speechDirectionSchema,
});

export const DayStartedPayloadSchema = z.object({
  day: z.number().int().min(1),
  diedLastNight: z.array(seatIdSchema),
  speechStartSeat: seatIdSchema,
});

/* ---- RFC-024 · 首夜与放逐遗言 ---- */

export const LastWordsStartedPayloadSchema = z.object({
  day: z.number().int().min(1),
  seats: z.array(seatIdSchema),
  mode: lastWordsModeSchema,
});

export const LastWordsPayloadSchema = SpeechPayloadSchema;

export const LastWordsSkippedPayloadSchema = z.object({ seat: seatIdSchema });

export const GameEndedPayloadSchema = z.object({
  result: z.enum(['wolf', 'good']),
  condition: z.string().min(1),
});

/** AI 的内心理由（RFC-007 §2.5 / RFC-014）：`seat` 是产出它的席位。 */
export const AiThoughtPayloadSchema = z.object({
  reason: z.string(),
  claim: z.unknown().optional(),
  decisionSeq: z.number().int().min(0),
  seat: z.number().int().min(1).max(9),
  speechSource: SpeechPayloadSchema.shape.speechSource,
  // 新字段可选：旧对局的事件流里没有，复盘仍按「发言」处理。
  phase: phaseSchema.optional(),
  decisionAction: z.string().optional(),
  target: z.union([z.number().int().min(1).max(9), z.literal('abstain')]).optional(),
  /** 无 target 的警长决策（上警 / 退水 / 撕徽 / 定序方向）的可读选择。 */
  detail: z.string().optional(),
});

/** 降级标记（RFC-010）：被降级的席位。 */
export const DegradedPayloadSchema = z.object({
  seat: z.number().int().min(1).max(9),
  reason: z.string().optional(),
  phase: z.string().optional(),
  fallbackText: z.string().optional(),
  speechSeq: z.number().int().positive().optional(),
  chatSeenThrough: z.number().int().nonnegative().optional(),
});

/** 狼队投票（RUL-13）。 */
export const WolfReadyMarkedPayloadSchema = z.object({
  seat: z.number().int().min(1).max(9),
});

export const WolfVoteCastPayloadSchema = z.object({
  seat: z.number().int().min(1).max(9),
  target: z.union([z.number().int().min(1).max(9), z.literal('abstain')]),
  confirmed: z.boolean(),
});

export const WolfVoteConfirmedPayloadSchema = z.object({
  seat: z.number().int().min(1).max(9),
});

export const WolfVoteRevealedPayloadSchema = z.object({
  votes: z.array(
    z.object({
      seat: z.number().int().min(1).max(9),
      target: z.union([z.number().int().min(1).max(9), z.literal('abstain')]),
      confirmed: z.boolean().optional(),
    }),
  ),
  tied: z.array(z.number().int().min(1).max(9)).optional(),
});

/** 已登记 payload schema 的事件，可以拿去 `makeEventEnvelopeSchema` 组合成完整校验。 */
export const PAYLOAD_SCHEMAS = {
  GAME_STARTED: GameStartedPayloadSchema,
  REJECTED: RejectedPayloadSchema,
  DAY_STARTED: DayStartedPayloadSchema,
  NIGHT_STARTED: z.object({ day: z.number().int().min(1).optional() }),
  WOLF_CHAT_POSTED: WolfChatPostedPayloadSchema,
  SELF_EXPOSE: SelfExposePayloadSchema,
  SPEECH: SpeechPayloadSchema,
  SPEECH_SKIPPED: SpeechSkippedPayloadSchema,
  VOTE_CAST: VoteCastPayloadSchema,
  VOTE_REVEALED: VoteRevealedPayloadSchema,
  WOLF_KILL_CHOSEN: WolfKillChosenPayloadSchema,
  SEER_CHECKED: SeerCheckedPayloadSchema,
  WITCH_POTION_USED: WitchPotionUsedPayloadSchema,
  PLAYER_DIED: PlayerDiedPayloadSchema,
  HUNTER_SHOOT: HunterShootPayloadSchema,
  PHASE_CHANGED: PhaseChangedPayloadSchema,
  GAME_ENDED: GameEndedPayloadSchema,
  AI_THOUGHT: AiThoughtPayloadSchema,
  DEGRADED: DegradedPayloadSchema,
  WOLF_READY_MARKED: WolfReadyMarkedPayloadSchema,
  WOLF_VOTE_CONFIRMED: WolfVoteConfirmedPayloadSchema,
  WOLF_VOTE_CAST: WolfVoteCastPayloadSchema,
  WOLF_VOTE_REVEALED: WolfVoteRevealedPayloadSchema,
  SHERIFF_ELECTION_STARTED: SheriffElectionStartedPayloadSchema,
  SHERIFF_SIGNUP: SheriffSignupPayloadSchema,
  SHERIFF_CANDIDATES: SheriffCandidatesPayloadSchema,
  SHERIFF_SPEECH: SheriffSpeechPayloadSchema,
  SHERIFF_SPEECH_SKIPPED: SheriffSpeechSkippedPayloadSchema,
  SHERIFF_WITHDRAWN: SheriffWithdrawnPayloadSchema,
  SHERIFF_VOTE_CAST: SheriffVoteCastPayloadSchema,
  SHERIFF_VOTE_REVEALED: SheriffVoteRevealedPayloadSchema,
  SHERIFF_ELECTED: SheriffElectedPayloadSchema,
  SHERIFF_ELECTION_FAILED: SheriffElectionFailedPayloadSchema,
  BADGE_TRANSFERRED: BadgeTransferredPayloadSchema,
  BADGE_DESTROYED: BadgeDestroyedPayloadSchema,
  SHERIFF_ORDER_CHOSEN: SheriffOrderChosenPayloadSchema,
  LAST_WORDS_STARTED: LastWordsStartedPayloadSchema,
  LAST_WORDS: LastWordsPayloadSchema,
  LAST_WORDS_SKIPPED: LastWordsSkippedPayloadSchema,
} as const;
