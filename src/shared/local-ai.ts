import { z } from 'zod';

export const LocalProviderSchema = z.enum(['codex', 'agy']);
export type LocalProvider = z.infer<typeof LocalProviderSchema>;
export const EffortSchema = z.enum(['low', 'medium', 'high', 'xhigh']);
export type Effort = z.infer<typeof EffortSchema>;
export const LocalSelectionSchema = z
  .object({
    provider: LocalProviderSchema,
    model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,89}$/),
    effort: EffortSchema,
  })
  .strict();
export type LocalSelection = z.infer<typeof LocalSelectionSchema>;
export const LocalCatalogSchema = z.array(
  z.object({
    provider: LocalProviderSchema,
    reason: z.string().optional(),
    options: z.array(LocalSelectionSchema),
  }),
);
export type LocalCatalog = z.infer<typeof LocalCatalogSchema>;
