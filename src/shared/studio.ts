import { z } from 'zod';
import { FAMILY_IDS } from './studio-families';
import { CHARACTER_IDS } from './characters';
import { ROLES, SEAT_IDS } from './domain';
import { LocalSelectionSchema } from './local-ai';
import { CountedVoteSchema, winModeSchema } from './schemas';

/** 仅用于视频对局。真人桌仍可全员弃票。 */
export const STUDIO_WOLF_RULE = '狼队每夜必刀一名非狼，禁自刀、禁空刀';
export const STUDIO_WOLF_NOTE = '为降低对局复杂度，' + STUDIO_WOLF_RULE + '。';

const seat = z.literal(SEAT_IDS);
const character = z.enum(CHARACTER_IDS);
/** 浏览器只能回送服务端公布的选项。密钥、环境变量名和接口地址均不进请求。 */
export const ModelIdSchema = z
  .string()
  .regex(/^(?!.*(?:\bsk-|:\/\/))[a-z0-9][a-z0-9._+:/@-]{0,127}$/i);
export const ChannelSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^(?!.*\bsk-)[\p{L}\p{N} .·_()-]+$/iu);
export const OpenAISelectionSchema = z.strictObject({
  provider: z.literal('openai'),
  channel: ChannelSchema,
  model: ModelIdSchema,
  route: z.string().regex(/^[a-f0-9]{24}$/),
  effort: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
});
export type OpenAISelection = z.infer<typeof OpenAISelectionSchema>;
export const StudioModelSchema = z.union([
  z.literal('deepseek'),
  LocalSelectionSchema,
  OpenAISelectionSchema,
]);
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
      previewFirst: z.literal(true).optional(),
    }),
  ]),
});
export type StudioRequest = z.infer<typeof StudioRequestSchema>;

export const EditSchema = z.enum(['strategy', 'suspense']);
export type Edit = z.infer<typeof EditSchema>;
export const StorySchema = z.templateLiteral(['story-', character]);
export type Story = z.infer<typeof StorySchema>;
export const ViewpointSchema = z.union([
  character,
  z.enum(['audience', 'all']),
  EditSchema,
  StorySchema,
]);
export type Viewpoint = z.infer<typeof ViewpointSchema>;
/** 狼队版仅从本机已经录完的节目制作，不作为网页或对局接口的请求参数。 */
export type RenderView = Viewpoint | 'pack';
export const storyOf = (id: (typeof CHARACTER_IDS)[number]): Story => `story-${id}`;
export const isStory = (view: Viewpoint): view is Story => view.startsWith('story-');
export const focusOf = (view: RenderView) =>
  CHARACTER_IDS.find((id) => view === id || view === storyOf(id));
export const DubRequestSchema = z.strictObject({
  token: z.uuid(),
  scope: z.enum(['suspense', 'strategy', 'library']),
});
export type DubRequest = z.infer<typeof DubRequestSchema>;
const count = z.number().int().nonnegative();
const OfferSchema = z.strictObject({
  token: z.uuid(),
  expires: z.number().int(),
  suspense: count,
  strategy: count,
  library: count,
});

const StudioUsageSchema = z.strictObject({
  channel: ChannelSchema,
  model: ModelIdSchema,
  returnedModel: ModelIdSchema.optional(),
  effort: OpenAISelectionSchema.shape.effort,
  calls: count,
  failed: count,
  missing: count,
  latencyMs: count,
  inputTokens: count,
  outputTokens: count,
  cachedTokens: count,
});
export type StudioUsage = z.infer<typeof StudioUsageSchema>;

export const StudioProgressSchema = z.object({
  id: z.uuid(),
  created: z.number().int(),
  demo: z.boolean(),
  voiced: z.boolean(),
  status: z.enum(['game', 'review', 'dubbing', 'ready', 'failed', 'cancelled']),
  day: z.number().int(),
  stage: z.string(),
  calls: z.number().int(),
  sharedGames: count.optional(),
  recordings: z.number().int(),
  missing: z.number().int(),
  total: z.number().int(),
  offer: OfferSchema.optional(),
  families: z.record(character, z.enum(FAMILY_IDS)).optional(),
  usage: z.array(StudioUsageSchema).max(9).optional(),
});
export type StudioProgress = z.infer<typeof StudioProgressSchema>;
export const StudioLibrarySchema = z.object({
  productions: z.array(StudioProgressSchema),
  deepseek: z.string().nullable(),
  openai: z
    .object({
      options: z.array(OpenAISelectionSchema),
      notice: z.string().optional(),
    })
    .optional(),
  voice: z.boolean(),
});
export type StudioLibrary = z.infer<typeof StudioLibrarySchema>;

export const StudioActorSchema = z.strictObject({
  seat,
  character,
  role: z.enum(ROLES).optional(),
  model: z.string().optional(),
  family: z.enum(FAMILY_IDS).optional(),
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

// 剪辑说明只引用已获准的角色和原话。原始素材、未选镜头和完整剪辑单留在服务端。
const quote = z.strictObject({ seat, text: z.string().min(1) });
const seconds = z.number().positive().max(30);
const detail = z.strictObject({
  kind: z.literal('detail'),
  label: z.string(),
  notes: z.array(quote).min(1).max(2),
});
const CutSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('wolfExit'), source: z.uuid() }),
  z.strictObject({ kind: z.literal('teaser'), detail: detail.optional() }),
  z.strictObject({
    kind: z.literal('excerpt'),
    detail: detail.optional(),
    from: z.number().nonnegative(),
    to: z.number().positive(),
    seconds,
  }),
  z.strictObject({
    kind: z.enum(['title', 'choice', 'outro']),
    faces: z.array(seat).max(2),
    seconds,
  }),
  z.strictObject({ kind: z.literal('summary'), notes: z.array(quote).min(1).max(3), seconds }),
  z.strictObject({ kind: z.literal('shot'), shooter: seat, target: seat, seconds }),
  detail,
  z.strictObject({ kind: z.literal('lineup'), seconds }),
  z.strictObject({
    kind: z.literal('brief'),
    deck: z.string(),
    wolfRule: z.string().optional(),
    seconds,
    rows: z.array(z.tuple([z.string(), z.string()])).length(3),
    note: z.string(),
    reference: z.array(z.strictObject({ title: z.string(), text: z.string() })).length(3),
  }),
  z.strictObject({ kind: z.literal('replay') }),
]);
export type Cut = z.infer<typeof CutSchema>;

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
    'mvp',
    'acceptance',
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
  cut: CutSchema.optional(),
  /** 仅在成片发言末尾显示的剪辑括注，不进入角色台词或配音。 */
  timeoutCaption: z.literal(true).optional(),
  audio: z.uuid().optional(),
});
export type Scene = z.infer<typeof SceneSchema>;

export function isPreview(scene: Scene) {
  return scene.cut?.kind === 'teaser' || scene.cut?.kind === 'excerpt';
}
export function isIntro(scene: Scene) {
  return isPreview(scene) || scene.cut?.kind === 'title' || scene.kind === 'opening';
}

/** 局内与揭晓分两份请求。保密视角在揭晓前不会预取全员身份。 */
export const ReelSchema = z.strictObject({
  cast: z.array(StudioActorSchema).length(9),
  scenes: z.array(SceneSchema).min(1),
});
export type Reel = z.infer<typeof ReelSchema>;
