import { LocalSelectionSchema } from './local-ai';
import { z } from 'zod';

import { AI_MODES } from './api';

// 形状与 `./replay` 的接口一致；这里不 import 它是为了避免循环依赖。

/**
 * 复盘快照的 Zod 契约（RFC-014 / API-1）。
 *
 * 与服务端生成的形状同源；客户端拿到后先 parse，字段对不上就回落到「没有复盘」，
 * 而不是在渲染层炸掉。
 */

const ClaimSchema = z.object({
  role: z.string().optional(),
  checks: z
    .array(z.object({ target: z.number().int(), result: z.enum(['wolf', 'not-wolf']) }))
    .optional(),
  accuses: z.array(z.object({ target: z.number().int(), as: z.enum(['wolf', 'seer']) })).optional(),
});

const seat = z.number().int().min(1).max(9);
const reference = z.number().int().positive();
const evidence = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('speech'),
    seat,
    text: z.string().refine((text) => text.trim().length > 0),
    thoughtSeq: reference.optional(),
  }),
  z.object({
    kind: z.literal('ballot'),
    votes: z.array(
      z.object({
        seat,
        target: z.union([seat, z.literal('abstain')]),
        halfVotes: z.union([z.literal(2), z.literal(3)]).optional(),
        thoughtSeq: reference.optional(),
      }),
    ),
    sheriffSeat: seat.nullable().optional(),
    opensPk: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('exile'), seat, ballotSeq: reference.optional() }),
  z.object({ kind: z.literal('end') }),
]);

export const ReplaySnapshotSchema = z.object({
  gameId: z.string(),
  seed: z.number().int(),
  finishedAt: z.number(),
  result: z.enum(['wolf', 'good']),
  winCondition: z.string(),
  // 旧快照没有这两个字段；新增快照从 GameRecord 复制，已释放局重开 / 拷问要用。
  aiMode: z.enum(AI_MODES).optional(),
  local: LocalSelectionSchema.optional(),
  playerSeat: z.number().int().min(1).max(9).optional(),
  timeline: z.array(
    z.object({
      seq: z.number().int(),
      day: z.number().int(),
      phase: z.string(),
      text: z.string(),
      // 个别条目的可选引用损坏时仍可阅读原记录。
      evidence: evidence.optional().catch(undefined),
    }),
  ),
  seats: z.array(
    z.object({
      seat: z.number().int(),
      role: z.string(),
      roleLabel: z.string(),
      personaId: z.string().nullable(),
      personaLabel: z.string().nullable(),
      alive: z.boolean(),
    }),
  ),
  thoughts: z.array(
    z.object({
      seq: z.number().int(),
      seat: z.number().int(),
      kind: z.enum(['speech', 'vote', 'night-action']),
      reason: z.string(),
      claim: ClaimSchema.optional(),
      chose: z.string(),
    }),
  ),
  degraded: z.array(z.number().int()),
  usage: z
    .object({
      calls: z.number().int(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      cachedTokens: z.number().int(),
    })
    .optional(),
});
