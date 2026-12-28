import { z } from 'zod';

// 模型只能报出能从台词听出的演法。禁止传任意指令、身份、阵营、真假或内心状态。
export const DeliverySchema = z.object({
  emotion: z.enum([
    'natural',
    'delighted',
    'curious',
    'defending',
    'firm',
    'gentle',
    'teasing',
    'regret',
  ]),
  intensity: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});
export type Delivery = z.infer<typeof DeliverySchema>;
export const optionalDelivery = DeliverySchema.optional().catch(undefined);
