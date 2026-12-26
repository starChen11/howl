import { z } from 'zod';

import { seatIdSchema } from './schemas';

/**
 * SSE 消息契约（RFC-010 §2.2）。
 *
 * 服务端与前端共用：前端的状态机（`src/client/use-stream.ts`）只认这五种消息。
 * `id` 恒等于对应事件的 `seq`（API-2）——断线重连靠它对齐。
 */

/** 超窗错误文案：客户端收到后需重拉权威快照再从可信位置恢复订阅。 */
export const SNAPSHOT_REQUIRED = 'SNAPSHOT_REQUIRED';

export const StreamMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('thinking'),
    id: z.number().int(),
    seat: seatIdSchema,
    cancelled: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('delta'),
    id: z.number().int(),
    seat: seatIdSchema,
    text: z.string(),
  }),
  z.object({
    type: z.literal('done'),
    id: z.number().int(),
    seat: seatIdSchema,
    text: z.string(),
    /** 服务端写入的可信来源；旧记录可缺省（RFC-010 §2.5）。 */
    speechSource: z.enum(['speaker', 'system', 'uncertain']).optional(),
  }),
  z.object({
    type: z.literal('degraded'),
    id: z.number().int(),
    seat: seatIdSchema,
    /** 与 `DEGRADED` payload 的可选字段对齐（RFC-026）。 */
    reason: z.string().optional(),
    phase: z.string().optional(),
    fallbackText: z.string().optional(),
    /** 被替代的本局发言事件序号；与 `DEGRADED.speechSeq` 对齐。 */
    speechSeq: z.number().int().positive().optional(),
    /** 本局连续降级次数；第 3 次后前端置 `warned`（AC-12）。 */
    consecutive: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('error'),
    id: z.number().int(),
    message: z.string(),
    /** 超窗时服务端交接的可信流序号起点（可选，兼容旧协议）。 */
    resumeAfter: z.number().int().min(0).optional(),
    /** 只续接该观察者有权看到的已触发警告，不发送计数或私密阶段。 */
    warned: z.literal(true).optional(),
  }),
]);

export type StreamMessage = z.infer<typeof StreamMessageSchema>;

/** 服务端把一条消息编码成 SSE 帧。`id:` 行就是 API-2 要求的 `seq`。 */
export function encodeSseFrame(message: StreamMessage): string {
  return `id: ${message.id}\ndata: ${JSON.stringify(message)}\n\n`;
}

/**
 * 解析一行 `data:` 里的 JSON。
 *
 * 解析失败返回 `undefined` 而不是抛错：流里混进一条坏帧不应该把整条连接打断。
 */
export function parseSseData(data: string): StreamMessage | undefined {
  try {
    const parsed: unknown = JSON.parse(data);
    const result = StreamMessageSchema.safeParse(parsed);
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}
