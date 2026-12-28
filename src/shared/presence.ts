import { z } from 'zod';
export const HEARTBEAT_MS = 10_000;
export const PAUSE_AFTER_MS = 30_000;
export const ABANDON_AFTER_MS = 300_000;
export const PresenceSchema = z.object({ status: z.enum(['active', 'finished', 'abandoned']) });
export const ResumeSchema = z.object({
  game: z
    .object({
      gameId: z.string(),
      suspended: z.boolean(),
      expiresAt: z.number(),
      model: z.string().optional(),
    })
    .nullable(),
});
export type ResumeGame = z.infer<typeof ResumeSchema>['game'];
