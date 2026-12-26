import { EventEmitter } from 'node:events';

import type { StreamMessage } from '@shared/stream';

/**
 * 进程内的事件总线（RFC-010 §2.2）。
 *
 * SSE 端点订阅它；AI 发言的增量（`thinking` / `delta` / `done` / `degraded`）由
 * **生产侧**（RFC-011 的 `SseOutputChannel`）发布。
 *
 * `delta` 不写进对局事件流（§4），所以它只能走这条总线——靠读 `record.events`
 * 永远读不到增量，这正是 Round 1 的 C-86。
 */

/** 每个对局保留的最近消息数（补偿窗口，Q-010-2）。 */
export const BUS_HISTORY = 200;

interface GameChannel {
  history: StreamMessage[];
  emitter: EventEmitter;
  ended: boolean;
  /** 是否曾因超过 `BUS_HISTORY` 挤出过旧消息。 */
  evicted: boolean;
  /** 被挤出窗口的历史消息中的最大 `id`。 */
  evictedMaxId: number;
}

function isDraftMessage(
  message: StreamMessage,
): message is Extract<StreamMessage, { type: 'thinking' | 'delta' }> {
  return message.type === 'thinking' || message.type === 'delta';
}

export class StreamBus {
  private readonly games = new Map<string, GameChannel>();

  private channelOf(gameId: string): GameChannel {
    const existing = this.games.get(gameId);
    if (existing !== undefined) return existing;

    const created: GameChannel = {
      history: [],
      emitter: new EventEmitter(),
      ended: false,
      evicted: false,
      evictedMaxId: 0,
    };
    // 每个连接都挂一个 listener；上限调高，免得 10 个观众就触发泄漏告警。
    created.emitter.setMaxListeners(64);
    this.games.set(gameId, created);
    return created;
  }

  publish(gameId: string, message: StreamMessage): void {
    const channel = this.channelOf(gameId);
    if (channel.ended) return;

    if (message.type === 'thinking') {
      // 新尝试和撤销都是草稿边界，重连时不应再送出同席同序号的旧增量。
      channel.history = channel.history.filter(
        (prev) => prev.id !== message.id || !isDraftMessage(prev) || prev.seat !== message.seat,
      );
    }
    channel.history.push(message);
    if (channel.history.length > BUS_HISTORY) {
      const dropped = channel.history.shift();
      if (dropped !== undefined) {
        channel.evicted = true;
        if (dropped.id > channel.evictedMaxId) channel.evictedMaxId = dropped.id;
      }
    }
    channel.emitter.emit('message', message);
  }

  /** 是否已经发生过超过 200 帧窗口的驱逐。 */
  hasEvicted(gameId: string): boolean {
    return this.games.get(gameId)?.evicted ?? false;
  }

  /** 当前补偿窗口内最早一条消息的 `id`；窗口为空返回 0。 */
  oldestId(gameId: string): number {
    return this.games.get(gameId)?.history[0]?.id ?? 0;
  }

  /** 在当前窗口内找出对调用方可见的最大流序号，用于超窗恢复交接，不泄露隐藏消息。 */
  latestVisibleId(gameId: string, isVisible: (message: StreamMessage) => boolean): number {
    const channel = this.games.get(gameId);
    if (channel === undefined) return 0;
    let latest = 0;
    for (const message of channel.history) {
      if (message.id > latest && isVisible(message)) latest = message.id;
    }
    return latest;
  }

  /**
   * 重连补偿：返回 `id > lastEventId` 的消息。
   *
   * 返回 `undefined` 表示断线位置已经早于窗口起点——**必须让客户端重拉快照**，
   * 不能只发窗口内那一段（那会静默丢掉中间的事件）。
   */
  replay(gameId: string, lastEventId: number): StreamMessage[] | undefined {
    const channel = this.channelOf(gameId);
    if (channel.history.length === 0) return [];

    const oldest = channel.history[0]?.id ?? 0;
    if (channel.evicted && lastEventId < oldest) return undefined;

    const atBreakpoint = channel.history.filter((message) => message.id === lastEventId);
    const afterBreakpoint = channel.history.filter((message) => message.id > lastEventId);

    // 若断点恰好落在窗口头部且该段头部已被挤出、窗口里又既没有开头也没有终稿，
    // 说明中间增量已经缺失，仍按超窗要求快照恢复。
    if (
      channel.evicted &&
      lastEventId === oldest &&
      channel.evictedMaxId >= lastEventId &&
      atBreakpoint.length > 0 &&
      !atBreakpoint.some((message) => message.type === 'thinking' || message.type === 'done')
    ) {
      return undefined;
    }

    // C-96：同一条发言的多个 `delta` 共享 `id = seq`。只有断点处确实存在流式增量
    // （`thinking` / `delta`）时，才把这一整段发言从头重放；单独的 `done` / `degraded`
    // 已是单帧终态，带同 id 重连无需重复推送。
    const hasStreamingSpeechAt = atBreakpoint.some(isDraftMessage);
    if (hasStreamingSpeechAt) {
      return [...atBreakpoint, ...afterBreakpoint];
    }

    return afterBreakpoint;
  }

  /**
   * 冷开或已同步权威快照后的续接：只返回 `id > afterId` 且未因驱逐丢头的消息，
   * 不再因旧历史超过 200 帧而触发循环 `SNAPSHOT_REQUIRED`。
   */
  replayFromSnapshot(gameId: string, afterId: number): StreamMessage[] {
    const channel = this.channelOf(gameId);
    if (channel.history.length === 0) return [];

    return channel.history.filter((message) => {
      if (message.id <= afterId) return false;
      if (channel.evicted && message.id <= channel.evictedMaxId && isDraftMessage(message)) {
        return false;
      }
      return true;
    });
  }

  subscribe(gameId: string, listener: (message: StreamMessage) => void): () => void {
    const channel = this.channelOf(gameId);
    channel.emitter.on('message', listener);
    return () => channel.emitter.off('message', listener);
  }

  end(gameId: string): void {
    const channel = this.games.get(gameId);
    if (channel === undefined || channel.ended) return;
    channel.ended = true;
    channel.emitter.emit('end');
  }

  onEnd(gameId: string, listener: () => void): () => void {
    const channel = this.channelOf(gameId);
    channel.emitter.on('end', listener);
    return () => channel.emitter.off('end', listener);
  }

  isEnded(gameId: string): boolean {
    return this.games.get(gameId)?.ended ?? false;
  }
}
