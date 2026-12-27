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

interface HistoryEntry {
  message: StreamMessage;
  /** 仅草稿消息（thinking / delta）携带：标识其所属的尝试代次。 */
  attempt?: number;
}

interface DraftAttempt {
  id: number;
  seat: number;
  attempt: number;
  /** 当前尝试是否已有帧被 200 帧窗口挤出（实际缺头）。 */
  evicted: boolean;
  /** 当前尝试是否已通过 `cancelled: true` 撤销。 */
  cancelled: boolean;
  /** 同序号同席位是否已经收到完整终稿 `done`。 */
  completed: boolean;
}

interface GameChannel {
  history: HistoryEntry[];
  emitter: EventEmitter;
  ended: boolean;
  /** 是否曾因超过 `BUS_HISTORY` 挤出过旧消息。 */
  evicted: boolean;
  /** 已被挤出且不可能再被当前尝试替代的最大 `id`（非草稿或已淘汰草稿）。 */
  evictedFloorMaxId: number;
  /** 已被挤出且已从 `drafts` 清理的最大草稿 `id`（不涵盖从未发过草稿的单帧终稿）。 */
  evictedDraftFloorMaxId: number;
  nextAttempt: number;
  drafts: Map<string, DraftAttempt>;
}

function isDraftMessage(
  message: StreamMessage,
): message is Extract<StreamMessage, { type: 'thinking' | 'delta' }> {
  return message.type === 'thinking' || message.type === 'delta';
}

function isCancelledThinking(message: StreamMessage): boolean {
  return message.type === 'thinking' && message.cancelled === true;
}

function draftKey(id: number, seat: number): string {
  return `${id}:${seat}`;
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
      evictedFloorMaxId: 0,
      evictedDraftFloorMaxId: 0,
      nextAttempt: 0,
      drafts: new Map(),
    };
    // 每个连接都挂一个 listener；上限调高，免得 10 个观众就触发泄漏告警。
    created.emitter.setMaxListeners(64);
    this.games.set(gameId, created);
    return created;
  }

  private isIntactDraftEntry(channel: GameChannel, entry: HistoryEntry): boolean {
    if (!isDraftMessage(entry.message)) return false;
    const draft = channel.drafts.get(draftKey(entry.message.id, entry.message.seat));
    return draft !== undefined && draft.attempt === entry.attempt && !draft.evicted;
  }

  private pruneDrafts(channel: GameChannel): void {
    const activeKeys = new Set<string>();
    for (const entry of channel.history) {
      if (isDraftMessage(entry.message)) {
        activeKeys.add(draftKey(entry.message.id, entry.message.seat));
      }
    }
    for (const [key, draft] of channel.drafts) {
      if (activeKeys.has(key)) continue;
      if (draft.evicted) {
        if (draft.id > channel.evictedFloorMaxId) {
          channel.evictedFloorMaxId = draft.id;
        }
        if (draft.id > channel.evictedDraftFloorMaxId) {
          channel.evictedDraftFloorMaxId = draft.id;
        }
      }
      channel.drafts.delete(key);
    }
  }

  publish(gameId: string, message: StreamMessage): void {
    const channel = this.channelOf(gameId);
    if (channel.ended) return;

    let attempt: number | undefined;
    if (message.type === 'thinking') {
      // 新尝试和撤销都是草稿边界，重连时不应再送出同席同序号的旧增量。
      channel.history = channel.history.filter(
        (prev) =>
          prev.message.id !== message.id ||
          !isDraftMessage(prev.message) ||
          prev.message.seat !== message.seat,
      );
      attempt = ++channel.nextAttempt;
      channel.drafts.set(draftKey(message.id, message.seat), {
        id: message.id,
        seat: message.seat,
        attempt,
        evicted: false,
        cancelled: message.cancelled === true,
        completed: false,
      });
    } else if (message.type === 'delta') {
      const key = draftKey(message.id, message.seat);
      const existing = channel.drafts.get(key);
      if (existing === undefined || existing.cancelled) {
        if (existing !== undefined) {
          channel.history = channel.history.filter(
            (prev) =>
              prev.message.id !== message.id ||
              !isDraftMessage(prev.message) ||
              prev.message.seat !== message.seat,
          );
        }
        attempt = ++channel.nextAttempt;
        channel.drafts.set(key, {
          id: message.id,
          seat: message.seat,
          attempt,
          evicted: false,
          cancelled: false,
          completed: false,
        });
      } else {
        attempt = existing.attempt;
      }
    } else if (message.type === 'done') {
      const existing = channel.drafts.get(draftKey(message.id, message.seat));
      if (existing !== undefined) {
        existing.completed = true;
      }
    }

    channel.history.push(attempt === undefined ? { message } : { message, attempt });
    if (channel.history.length > BUS_HISTORY) {
      const dropped = channel.history.shift();
      if (dropped !== undefined) {
        channel.evicted = true;
        if (isDraftMessage(dropped.message) && dropped.attempt !== undefined) {
          const current = channel.drafts.get(draftKey(dropped.message.id, dropped.message.seat));
          if (current !== undefined && current.attempt === dropped.attempt) {
            current.evicted = true;
          } else {
            if (dropped.message.id > channel.evictedFloorMaxId) {
              channel.evictedFloorMaxId = dropped.message.id;
            }
            if (dropped.message.id > channel.evictedDraftFloorMaxId) {
              channel.evictedDraftFloorMaxId = dropped.message.id;
            }
          }
        } else if (dropped.message.id > channel.evictedFloorMaxId) {
          channel.evictedFloorMaxId = dropped.message.id;
        }
      }
    }

    if (channel.drafts.size > BUS_HISTORY) {
      this.pruneDrafts(channel);
    }

    channel.emitter.emit('message', message);
  }

  /** 是否已经发生过超过 200 帧窗口的驱逐。 */
  hasEvicted(gameId: string): boolean {
    return this.games.get(gameId)?.evicted ?? false;
  }

  /** 当前补偿窗口内最早一条消息的 `id`；窗口为空返回 0。 */
  oldestId(gameId: string): number {
    return this.games.get(gameId)?.history[0]?.message.id ?? 0;
  }

  /** 仍有效（未被新尝试替代）的已驱逐历史消息最大 `id`。 */
  activeEvictedMaxId(gameId: string): number {
    const channel = this.games.get(gameId);
    if (channel === undefined) return 0;
    let max = channel.evictedFloorMaxId;
    for (const draft of channel.drafts.values()) {
      if (draft.evicted && draft.id > max) max = draft.id;
    }
    return max;
  }

  /** 返回当前仍在活跃状态、但当前尝试已因超窗丢头的草稿集合（`${id}:${seat}` → 尝试代次）。 */
  headlessDraftAttempts(gameId: string): Map<string, number> {
    const channel = this.games.get(gameId);
    const result = new Map<string, number>();
    if (channel === undefined) return result;
    for (const [key, draft] of channel.drafts) {
      if (draft.evicted && !draft.cancelled && !draft.completed) {
        result.set(key, draft.attempt);
      }
    }
    return result;
  }

  /** 查询某序号与席位当前草稿尝试的代次。 */
  currentAttemptOf(gameId: string, id: number, seat: number): number | undefined {
    return this.games.get(gameId)?.drafts.get(draftKey(id, seat))?.attempt;
  }

  /** 在当前窗口内找出对调用方可见的最大流序号，用于超窗恢复交接，不泄露隐藏消息。 */
  latestVisibleId(gameId: string, isVisible: (message: StreamMessage) => boolean): number {
    const channel = this.games.get(gameId);
    if (channel === undefined) return 0;
    let latest = 0;
    for (const { message } of channel.history) {
      if (message.id > latest && isVisible(message)) latest = message.id;
    }
    return latest;
  }

  /**
   * 重连补偿：返回 `id > lastEventId` 的消息（断点处存在流式草稿且当前尝试完整时从头重放）。
   *
   * 返回 `undefined` 表示断线位置早于有效窗口起点或断点处活跃草稿已缺头——
   * **必须让客户端重拉快照**，不能只发残段（那会静默丢掉前缀或中间事件）。
   */
  replay(
    gameId: string,
    lastEventId: number,
    options?: { committedSeq?: number },
  ): StreamMessage[] | undefined {
    const channel = this.channelOf(gameId);
    if (channel.history.length === 0) return [];

    const oldest = channel.history[0]?.message.id ?? 0;
    if (channel.evicted && lastEventId < oldest) {
      const committedSeq = options?.committedSeq;
      const caughtUpToCommitted = committedSeq !== undefined && lastEventId >= committedSeq;
      if (!caughtUpToCommitted || this.activeEvictedMaxId(gameId) > lastEventId) {
        return undefined;
      }
    }

    const atBreakpoint = channel.history.filter((entry) => entry.message.id === lastEventId);
    const afterBreakpoint = channel.history.filter((entry) => entry.message.id > lastEventId);

    // 若断点处活跃草稿的当前尝试已丢头且尚无终稿，说明头部增量已缺失，仍按超窗要求快照恢复。
    const hasHeadlessDraftAt = atBreakpoint.some(
      (entry) => isDraftMessage(entry.message) && !this.isIntactDraftEntry(channel, entry),
    );
    const hasDoneAt = atBreakpoint.some((entry) => entry.message.type === 'done');
    const intactKeys = new Set<string>();
    for (const entry of atBreakpoint) {
      if (isDraftMessage(entry.message) && this.isIntactDraftEntry(channel, entry)) {
        intactKeys.add(draftKey(entry.message.id, entry.message.seat));
      }
    }
    // 草稿与终稿共用一个游标。无论终稿是否曾推到总线，只要该序号的草稿已被挤出窗口且窗口内已无终稿，
    // 断点仍可能停在半句，必须要求快照恢复或补回已提交终稿，不能跳过该序号直接续播下一席。
    // 0 代表从头订阅。尚未驱逐草稿时的初始序号不能让冷开误走快照分支。
    let lostDraft =
      lastEventId > 0 && intactKeys.size === 0 && channel.evictedDraftFloorMaxId === lastEventId;
    if (!lostDraft) {
      for (const [key, draft] of channel.drafts) {
        if (draft.id === lastEventId && draft.evicted && !intactKeys.has(key)) {
          lostDraft = true;
          break;
        }
      }
    }
    if (lostDraft && !hasDoneAt) return undefined;
    if (hasHeadlessDraftAt && !hasDoneAt) {
      return undefined;
    }

    const keepEntry = (entry: HistoryEntry) =>
      !isDraftMessage(entry.message) || this.isIntactDraftEntry(channel, entry);
    const usableAt = atBreakpoint.filter(keepEntry).map((entry) => entry.message);
    const usableAfter = afterBreakpoint.filter(keepEntry).map((entry) => entry.message);

    // C-96：同一条发言的多个 `delta` 共享 `id = seq`。只有断点处确实存在流式增量
    // （`thinking` / `delta`）时，才把这一整段发言从头重放；单独的 `done` / `degraded`
    // 已是单帧终态，带同 id 重连无需重复推送。
    const hasStreamingSpeechAt = atBreakpoint.some((entry) => isDraftMessage(entry.message));
    if (hasStreamingSpeechAt || lostDraft) {
      return [...usableAt, ...usableAfter];
    }

    return usableAfter;
  }

  /**
   * 冷开或已同步权威快照后的续接：只返回 `id > afterId`（及可选 `includeDraftAt` 处
   * 未落盘的当前完整尝试）且当前尝试未因驱逐丢头的消息，
   * 不再因旧历史超过 200 帧而触发循环 `SNAPSHOT_REQUIRED`。
   */
  replayFromSnapshot(
    gameId: string,
    afterId: number,
    options?: { includeDraftAt?: number },
  ): StreamMessage[] {
    const channel = this.channelOf(gameId);
    if (channel.history.length === 0) return [];

    const includeDraftAt = options?.includeDraftAt;
    const messages: StreamMessage[] = [];
    for (const entry of channel.history) {
      const { message } = entry;
      if (isDraftMessage(message)) {
        if (isCancelledThinking(message)) continue;
        if (!this.isIntactDraftEntry(channel, entry)) continue;
        if (
          message.id > afterId ||
          (includeDraftAt !== undefined && message.id === includeDraftAt)
        ) {
          messages.push(message);
        }
        continue;
      }
      if (
        message.id > afterId ||
        (includeDraftAt !== undefined && message.type === 'done' && message.id === includeDraftAt)
      ) {
        messages.push(message);
      }
    }
    return messages;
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
