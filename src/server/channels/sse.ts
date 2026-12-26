import type { DegradedDetail, OutputChannel, SpeechChunk } from '@shared/channels';

import type { StreamBus } from '../stream/bus';

/**
 * SSE 输出通道（RFC-011 §2.3）。
 *
 * 把 AI 发言的增量推到 RFC-010 的流式端点。`delta` 不写进对局事件流（RFC-010 §4），
 * 所以只能走总线。
 */
export class SseOutputChannel implements OutputChannel {
  private readonly bus: StreamBus;
  private readonly gameId: string;

  constructor(bus: StreamBus, gameId: string) {
    this.bus = bus;
    this.gameId = gameId;
  }

  thinking(seat: number, id: number, options?: { cancelled: true }): void {
    this.bus.publish(this.gameId, { type: 'thinking', id, seat: seat as never, ...options });
  }

  emit(chunk: SpeechChunk): void {
    if (chunk.final) {
      this.bus.publish(this.gameId, {
        type: 'done',
        id: chunk.id,
        seat: chunk.seat,
        text: chunk.text,
        ...(chunk.speechSource === undefined ? {} : { speechSource: chunk.speechSource }),
      });
      return;
    }

    this.bus.publish(this.gameId, {
      type: 'delta',
      id: chunk.id,
      seat: chunk.seat,
      text: chunk.text,
    });
  }

  degraded(seat: number, id: number, detail: DegradedDetail = {}): void {
    this.bus.publish(this.gameId, {
      type: 'degraded',
      id,
      seat: seat as never,
      ...(detail.reason === undefined ? {} : { reason: detail.reason }),
      ...(detail.phase === undefined ? {} : { phase: detail.phase }),
      ...(detail.fallbackText === undefined ? {} : { fallbackText: detail.fallbackText }),
      ...(detail.speechSeq === undefined ? {} : { speechSeq: detail.speechSeq }),
      ...(detail.consecutive === undefined ? {} : { consecutive: detail.consecutive }),
    });
  }

  async flush(): Promise<void> {
    // 总线是同步的：这里存在的意义是让「批量发送」将来可以插进来。
    await Promise.resolve();
  }
}
