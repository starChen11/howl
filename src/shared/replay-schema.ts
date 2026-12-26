import { z } from 'zod';

import { AI_MODES } from './api';
import {
  DEGRADATION_ACTIONS,
  DEGRADATION_REASONS,
  DEGRADATION_REASON_LABELS,
  SPEECH_SOURCES,
  degradationActionForPhase,
} from './degradation';
import { PHASES } from './domain';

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
const nonEmptyText = z.string().refine((text) => text.trim().length > 0);

export const SpeechSourceSchema = z.enum(SPEECH_SOURCES);

export const ReplayDegradationSchema = z
  .object({
    seat,
    action: z.enum(DEGRADATION_ACTIONS),
    reason: z.enum(DEGRADATION_REASONS),
    reasonLabel: nonEmptyText,
    source: z.enum(['system', 'uncertain']).optional(),
    speechSeq: reference.optional(),
    fallbackText: nonEmptyText.optional(),
    phase: z.enum(PHASES).optional(),
    detail: nonEmptyText,
  })
  .refine((value) => value.reasonLabel === DEGRADATION_REASON_LABELS[value.reason], {
    message: 'reasonLabel 必须与白名单原因一致',
  })
  .refine(
    (value) =>
      value.speechSeq === undefined || (value.action === 'speech' && value.source === 'system'),
    { message: '只有已核实的系统代发才能关联原发言序号' },
  )
  .refine(
    (value) => value.phase === undefined || degradationActionForPhase(value.phase) === value.action,
    { message: 'phase 与 action 必须一致' },
  )
  .refine(
    (value) =>
      value.fallbackText === undefined ||
      value.action === 'speech' ||
      (value.action === 'unknown' && value.source === 'uncertain'),
    { message: '非发言动作不得携带替代短句' },
  );

const evidence = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('speech'),
    seat,
    text: nonEmptyText,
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

const timelineEntry = z
  .object({
    seq: z.number().int(),
    day: z.number().int(),
    phase: z.string(),
    text: z.string(),
    speechSource: SpeechSourceSchema.optional().catch(undefined),
    degradedSeq: reference.optional().catch(undefined),
    degradation: ReplayDegradationSchema.optional().catch(undefined),
    // 个别条目的可选引用损坏时仍可阅读原记录。
    evidence: evidence.optional().catch(undefined),
  })
  .transform((entry) => {
    const out: {
      seq: number;
      day: number;
      phase: string;
      text: string;
      speechSource?: z.infer<typeof SpeechSourceSchema>;
      degradedSeq?: number;
      degradation?: z.infer<typeof ReplayDegradationSchema>;
      evidence?: z.infer<typeof evidence>;
    } = {
      seq: entry.seq,
      day: entry.day,
      phase: entry.phase,
      text: entry.text,
    };
    if (entry.speechSource !== undefined) out.speechSource = entry.speechSource;
    if (entry.degradedSeq !== undefined && entry.speechSource === 'system') {
      out.degradedSeq = entry.degradedSeq;
    }
    if (entry.degradation !== undefined) out.degradation = entry.degradation;
    const blockedSpeech =
      entry.evidence?.kind === 'speech' &&
      (entry.speechSource === 'system' || entry.speechSource === 'uncertain');
    if (entry.evidence !== undefined && !blockedSpeech) out.evidence = entry.evidence;
    return out;
  });

export const ReplaySnapshotSchema = z.object({
  gameId: z.string(),
  seed: z.number().int(),
  finishedAt: z.number(),
  result: z.enum(['wolf', 'good']),
  winCondition: z.string(),
  // 旧快照没有这两个字段；新增快照从 GameRecord 复制，已释放局重开 / 拷问要用。
  aiMode: z.enum(AI_MODES).optional(),
  playerSeat: z.number().int().min(1).max(9).optional(),
  timeline: z.array(timelineEntry),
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
