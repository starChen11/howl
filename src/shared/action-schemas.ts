import { z } from 'zod';

import { ACTION_TYPES, WITCH_POTIONS } from './actions';
import {
  LAST_WORDS_MODES,
  PHASES,
  SEAT_IDS,
  SHERIFF_ELECTION_FAILURE_REASONS,
  SHERIFF_VOTE_ROUNDS,
  SPEECH_DIRECTIONS,
  WIN_MODES,
} from './domain';
import { GAME_EVENT_TYPES, SELF_VISIBILITY_PREFIX } from './events';

/**
 * 动作和事件信封的共享校验，由 `schemas.ts` 统一导出（API-1 / NFR-14）。
 *
 * 范围（RFC-001 C-10）：本 RFC 只定义**信封**与**动作**的 schema。
 * 十个 action 在 RFC-001 §2.3 已完整定义，因此可以一次写全；事件 payload 的 schema
 * 由拥有该 payload 语义的 RFC 追加（`GameStartedPayload` 归 RFC-002，
 * `DayStartedPayload` 归 RFC-004），因为它们此刻还不存在，现在写只会写成猜测。
 *
 * 刻意**不做**「schema 输出类型 = `Action`」的静态断言：zod 的 `.optional()` 推出的是
 * `target?: SeatId | undefined`，而 `exactOptionalPropertyTypes` 下 `Action` 的
 * `target?: SeatId` 不接受显式 `undefined`，两者天生不兼容。用 `as` 架桥会把这件事藏起来；
 * 改为在 `tests/shared/actions.test.ts` 里用 `@ts-expect-error` 夹具证明 `Action` 的严格性。
 */

const timestampSchema = z.number().int().nonnegative();

export const seatIdSchema = z.literal(SEAT_IDS);
export const actionTypeSchema = z.enum(ACTION_TYPES);
export const phaseSchema = z.enum(PHASES);
export const deathCauseSchema = z.enum(['wolf', 'poison', 'lynch', 'shoot', 'self-expose']);
export const winModeSchema = z.enum(WIN_MODES);
export const witchPotionSchema = z.enum(WITCH_POTIONS);
export const speechDirectionSchema = z.enum(SPEECH_DIRECTIONS);
export const sheriffVoteRoundSchema = z.enum(SHERIFF_VOTE_ROUNDS);
export const sheriffElectionFailureReasonSchema = z.enum(SHERIFF_ELECTION_FAILURE_REASONS);
export const lastWordsModeSchema = z.enum(LAST_WORDS_MODES);

/** `self:<seat>` 的合法集合由 `SEAT_IDS` 派生，不存在两个地方各写一份座位表的可能。 */
export const SELF_VISIBILITY_PATTERN = new RegExp(
  `^${SELF_VISIBILITY_PREFIX}(?:${SEAT_IDS.join('|')})$`,
);

export const visibilitySchema = z.union([
  z.enum(['public', 'wolves', 'seer', 'witch', 'hunter', 'server']),
  z.string().regex(SELF_VISIBILITY_PATTERN),
]);

export const rngStateSchema = z.object({ __rng: z.number() });

/** 事件类型必须是 `GameEventMap` 的成员（DATA-2），此处把运行时清单接进校验。 */
export const eventTypeSchema = z.enum(GAME_EVENT_TYPES);

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('START'),
    ts: timestampSchema,
    seed: z.number().int(),
    mode: winModeSchema,
    playerSeat: seatIdSchema.nullable(),
  }),
  z.object({
    type: z.literal('WOLF_CHAT'),
    ts: timestampSchema,
    seat: seatIdSchema,
    text: z.string(),
  }),
  z.object({
    type: z.literal('WOLF_KILL'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: seatIdSchema,
  }),
  z.object({
    type: z.literal('WOLF_READY'),
    ts: timestampSchema,
    seat: seatIdSchema,
  }),
  z.object({
    type: z.literal('WOLF_VOTE'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: z.union([seatIdSchema, z.literal('abstain')]),
    confirmed: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('WOLF_VOTE_CONFIRM'),
    ts: timestampSchema,
    seat: seatIdSchema,
  }),
  z.object({
    type: z.literal('SEER_CHECK'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: seatIdSchema,
  }),
  z
    .object({
      type: z.literal('WITCH_ACT'),
      ts: timestampSchema,
      seat: seatIdSchema,
      potion: witchPotionSchema,
      target: seatIdSchema.optional(),
    })
    // §2.3 的约束：`potion: 'none'` 与省略 `target` 配套（RUL-3 / RUL-7）。
    // 前端限制可以被绕过，所以这条语义必须落在服务端校验里（SEC-4）。
    .refine(
      (value) =>
        value.potion === 'none' ? value.target === undefined : value.target !== undefined,
      {
        message: "potion 为 'none' 时不得带 target；'heal' / 'poison' 必须带 target",
        path: ['target'],
      },
    ),
  z.object({
    type: z.literal('HUNTER_SHOOT'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: seatIdSchema.optional(),
  }),
  z.object({
    type: z.literal('SPEECH'),
    ts: timestampSchema,
    seat: seatIdSchema,
    text: z.string(),
  }),
  z.object({
    type: z.literal('SPEECH_SKIP'),
    ts: timestampSchema,
    seat: seatIdSchema,
  }),
  z.object({
    type: z.literal('VOTE'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: z.union([seatIdSchema, z.literal('abstain')]),
  }),
  z.object({
    type: z.literal('SELF_EXPOSE'),
    ts: timestampSchema,
    seat: seatIdSchema,
  }),
  z.object({
    type: z.literal('SHERIFF_SIGNUP'),
    ts: timestampSchema,
    seat: seatIdSchema,
    run: z.boolean(),
  }),
  z.object({
    type: z.literal('SHERIFF_WITHDRAW'),
    ts: timestampSchema,
    seat: seatIdSchema,
    withdraw: z.boolean(),
  }),
  z.object({
    type: z.literal('SHERIFF_VOTE'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: z.union([seatIdSchema, z.literal('abstain')]),
  }),
  z.object({
    type: z.literal('BADGE_TRANSFER'),
    ts: timestampSchema,
    seat: seatIdSchema,
    target: z.union([seatIdSchema, z.literal('tear')]),
  }),
  z.object({
    type: z.literal('SHERIFF_ORDER'),
    ts: timestampSchema,
    seat: seatIdSchema,
    startSeat: seatIdSchema,
    direction: speechDirectionSchema,
  }),
]);

/**
 * 事件信封的 schema 工厂。
 *
 * 后续 RFC 用法：`makeEventEnvelopeSchema(GameStartedPayloadSchema)`。
 * 工厂而不是可变注册表，是为了让「哪些 payload 已有 schema」在类型层面可见，
 * 不需要在运行时维护一个全局 map。
 */
export function makeEventEnvelopeSchema<P extends z.ZodType>(payload: P) {
  return z.object({
    gameId: z.string().min(1),
    seq: z.number().int().positive(),
    ts: timestampSchema,
    type: eventTypeSchema,
    visibleTo: visibilitySchema,
    rngAfter: rngStateSchema.optional(),
    payload,
  });
}

/** 只校验信封、不校验 payload 形状。payload 级校验由各自的 RFC 追加。 */
export const EventSchema = makeEventEnvelopeSchema(z.unknown());
