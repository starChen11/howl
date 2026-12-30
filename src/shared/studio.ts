import { z } from 'zod';
import { CHARACTER_IDS } from './characters';
import { ROLES, SEAT_IDS } from './domain';
import { LocalSelectionSchema } from './local-ai';
import { CountedVoteSchema, winModeSchema } from './schemas';

const seat = z.literal(SEAT_IDS);
const character = z.enum(CHARACTER_IDS);
export const StudioModelSchema = z.union([z.literal('deepseek'), LocalSelectionSchema]);
export type StudioModel = z.infer<typeof StudioModelSchema>;
export const StudioRequestSchema = z.strictObject({
  id: z.uuid(),
  mode: winModeSchema,
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('demo') }),
    z.strictObject({
      kind: z.literal('models'),
      cast: z.record(character, StudioModelSchema),
      voice: z.boolean(),
    }),
  ]),
});
export type StudioRequest = z.infer<typeof StudioRequestSchema>;

export const ViewpointSchema = z.union([character, z.enum(['audience', 'roles', 'all'])]);
export type Viewpoint = z.infer<typeof ViewpointSchema>;

export const StudioProgressSchema = z.object({
  id: z.uuid(),
  created: z.number().int(),
  demo: z.boolean(),
  voiced: z.boolean(),
  status: z.enum(['game', 'review', 'dubbing', 'ready', 'failed', 'cancelled']),
  day: z.number().int(),
  stage: z.string(),
  calls: z.number().int(),
  recordings: z.number().int(),
  missing: z.number().int(),
  total: z.number().int(),
});
export type StudioProgress = z.infer<typeof StudioProgressSchema>;
export const StudioLibrarySchema = z.object({
  productions: z.array(StudioProgressSchema),
  deepseek: z.string().nullable(),
  voice: z.boolean(),
});
export type StudioLibrary = z.infer<typeof StudioLibrarySchema>;

export const StudioActorSchema = z.strictObject({
  seat,
  character,
  role: z.enum(ROLES).optional(),
  model: z.string().optional(),
});
export type StudioActor = z.infer<typeof StudioActorSchema>;

// 只携带当前视角获准的行动与计票结果，头像、姓名取自同一视角的演员表。
const BoardSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('nightVote'),
    votes: z
      .array(z.strictObject({ seat, target: z.union([seat, z.literal('abstain')]) }))
      .min(1)
      .max(3),
    tied: z.array(seat).optional(),
  }),
  z.strictObject({ kind: z.literal('attack'), target: seat, wolves: z.array(seat).min(1).max(3) }),
  z.strictObject({
    kind: z.literal('check'),
    actor: seat,
    target: seat,
    result: z.enum(['wolf', 'not-wolf']),
  }),
  z.strictObject({
    kind: z.literal('potion'),
    actor: seat,
    potion: z.enum(['heal', 'poison', 'none']),
    target: seat.optional(),
    knownKillTarget: seat.nullable(),
  }),
  z.strictObject({ kind: z.enum(['candidates', 'withdrawn']), seats: z.array(seat).min(1).max(9) }),
  z.strictObject({ kind: z.enum(['final', 'elected']) }),
  z.strictObject({ kind: z.literal('vote'), votes: z.array(CountedVoteSchema).min(1).max(9) }),
]);

export const SceneSchema = z.strictObject({
  // 跨视角对齐同一幕，随机值不会暴露不可见动作的数量或时序。
  marker: z.uuid(),
  kind: z.enum([
    'opening',
    'event',
    'speech',
    'thought',
    'reveal',
    'question',
    'answer',
    'verdict',
    'closing',
  ]),
  title: z.string(),
  day: z.number().int(),
  night: z.boolean(),
  text: z.string(),
  seat: seat.optional(),
  target: seat.optional(),
  out: z.array(seat),
  sheriff: seat.optional(),
  rules: z
    .strictObject({
      page: z.literal([1, 2, 3]),
      rows: z.array(z.tuple([z.string(), z.string()])).length(3),
      note: z.string(),
    })
    .optional(),
  board: BoardSchema.optional(),
  audio: z.uuid().optional(),
});
export type Scene = z.infer<typeof SceneSchema>;

/** 局内与揭晓分两份请求。保密视角在揭晓前不会预取全员身份。 */
export const ReelSchema = z.strictObject({
  cast: z.array(StudioActorSchema).length(9),
  scenes: z.array(SceneSchema).min(1),
});
export type Reel = z.infer<typeof ReelSchema>;
