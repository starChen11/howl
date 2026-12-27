import { PassThrough } from 'node:stream';

import type { FastifyInstance } from 'fastify';

import { normalizeDegradationReason } from '@shared/degradation';
import { isSpeechEvent, type EventEnvelope } from '@shared/events';
import { encodeSseFrame, SNAPSHOT_REQUIRED, type StreamMessage } from '@shared/stream';
import { isVisibleTo } from '@shared/visibility';

import { degradationStateFor } from '../ai/decision-outcome';
import { UNSTABLE_AFTER } from '../llm/degrade';
import { resolveSession } from '../session';
import { committedMessages, isStreamMessageVisible } from '../stream/committed';
import type { GameRecord, GameRegistry } from '../store/game-registry';
import type { StreamBus } from '../stream/bus';

export { committedMessages } from '../stream/committed';

/**
 * SSE 端点（RFC-010 §2.2）。
 *
 * 协议要求：
 * - 每条消息的 `id` 等于对应事件的 `seq`（API-2）；
 * - 断线重连带 `Last-Event-ID` 后从下一个 `seq` 继续，不重复、不丢失（AC-5）；
 * - 已落盘为非发言事件（直跳、被拒或阶段推进）或错席事件的旧草稿不得重放；
 * - 超过 200 帧窗口时，旧游标重连显式返回 `SNAPSHOT_REQUIRED` 并附可信 `resumeAfter`；
 *   冷开与已同步最新快照的恢复连接不再陷入循环要求快照。
 */

export interface StreamRoutesOptions {
  registry: GameRegistry;
  bus: StreamBus;
  production: boolean;
}

interface StreamQuery {
  after?: string;
  version?: string;
  snapshot?: string;
}

function parseSeq(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function isDraftMessage(
  message: StreamMessage,
): message is Extract<StreamMessage, { type: 'thinking' | 'delta' }> {
  return message.type === 'thinking' || message.type === 'delta';
}

function isCancelledThinking(message: StreamMessage): boolean {
  return message.type === 'thinking' && message.cancelled === true;
}

function indexEventsBySeq(
  events: readonly EventEnvelope[],
): Readonly<Record<number, EventEnvelope>> {
  const index: Record<number, EventEnvelope> = {};
  for (const event of events) index[event.seq] = event;
  return index;
}

function sanitizeOutboundMessage(message: StreamMessage): StreamMessage {
  if (message.type !== 'degraded' || message.reason === undefined) return message;
  const reason = normalizeDegradationReason(message.reason);
  return reason === message.reason ? message : { ...message, reason };
}

function filterBusMessages(
  messages: readonly StreamMessage[],
  record: GameRecord,
  state: ReturnType<GameRegistry['stateOf']>,
  eventsBySeq: Readonly<Record<number, EventEnvelope>>,
): StreamMessage[] {
  return messages.filter((message) => {
    if (!isStreamMessageVisible(message, record, state, eventsBySeq)) return false;
    if (!isDraftMessage(message) || message.id > state.seq) return true;
    // 已提交版本覆盖到的序号：只有同局、同席且可见的真实发言才允许保留草稿（后面紧跟 done）；
    // 直跳、被拒改选跳过、阶段跳转或被他人占号的旧草稿一律丢弃，绝不残留。
    const committed = eventsBySeq[message.id];
    if (committed === undefined || committed.gameId !== record.gameId) return false;
    if (!isSpeechEvent(committed)) return false;
    if (!isVisibleTo(committed, record.playerSeat, state)) return false;
    const seat = (committed.payload as { seat?: number }).seat;
    return seat === message.seat;
  });
}

function mergeOrdered(
  fromBus: readonly StreamMessage[],
  committed: readonly StreamMessage[],
): StreamMessage[] {
  const committedDegradedIds = new Set(
    committed.filter((message) => message.type === 'degraded').map((message) => message.id),
  );
  const keptBus = fromBus.filter(
    (message) => !(message.type === 'degraded' && committedDegradedIds.has(message.id)),
  );
  const busIds = new Set(keptBus.map((message) => message.id));
  // 同一段发言可能「总线只有部分增量、committed 已有完结的 done」。
  // 这时不能把 committed 整条丢掉，否则客户端停在 speaking 半句。
  const extras = committed.filter((message) => {
    if (!busIds.has(message.id)) return true;
    return (
      message.type === 'done' &&
      !keptBus.some((busMessage) => busMessage.id === message.id && busMessage.type === 'done')
    );
  });
  // 同 id 时总线的增量在前、committed 的 done 在后：反过来会出现
  // `done → thinking → delta`，客户端最终停在 speaking 半句（C-86）。
  return [...keptBus, ...extras].sort((a, b) => a.id - b.id);
}

function triggersWarning(
  message: StreamMessage,
): message is Extract<StreamMessage, { type: 'degraded' }> {
  return message.type === 'degraded' && (message.consecutive ?? 0) >= UNSTABLE_AFTER;
}

export function registerStreamRoutes(app: FastifyInstance, options: StreamRoutesOptions): void {
  const { registry, bus, production } = options;

  app.get<{ Params: { id: string }; Querystring: StreamQuery }>(
    '/api/games/:id/stream',
    async (request, reply) => {
      const { session } = await resolveSession(registry, request, reply, production);
      const record = await registry.getGame(request.params.id);

      if (record === undefined || !session.gameIds.includes(record.gameId)) {
        return reply.code(404).send({ error: 'GAME_NOT_FOUND', message: '对局不存在' });
      }
      if (record.events.length === 0) {
        return reply.code(410).send({ error: 'GAME_EXPIRED', message: '对局已释放' });
      }

      // 浏览器原生 EventSource 自动重连时会带 Last-Event-ID header，必须优先于 URL 查询参数。
      const headerId = parseSeq(request.headers['last-event-id']);
      const queryAfter = headerId === undefined ? parseSeq(request.query.after) : undefined;
      const snapshotVersion = headerId === undefined ? parseSeq(request.query.version) : undefined;
      const snapshotRecovery = headerId === undefined && request.query.snapshot === '1';
      const cursor = headerId ?? queryAfter;
      const hasCursor = cursor !== undefined;

      reply
        .header('content-type', 'text/event-stream; charset=utf-8')
        .header('cache-control', 'no-cache')
        .header('connection', 'keep-alive');

      const stream = new PassThrough();
      const state = registry.stateOf(record);
      const eventsBySeq = indexEventsBySeq(record.events);
      const isVisible = (message: StreamMessage) =>
        isStreamMessageVisible(message, record, state, eventsBySeq);

      const sendSnapshotRequired = (atId: number) => {
        const resumeAfter = Math.max(state.seq, bus.latestVisibleId(record.gameId, isVisible));
        stream.end(
          encodeSseFrame({
            type: 'error',
            id: atId,
            message: SNAPSHOT_REQUIRED,
            resumeAfter,
            ...(degradationStateFor(record, record.playerSeat, state).warned
              ? { warned: true as const }
              : {}),
          }),
        );
        return reply.send(stream);
      };

      let fromBus: StreamMessage[];
      let committed: StreamMessage[];
      const sentDoneIds = new Set<number>();

      if (!hasCursor) {
        // 冷开（无游标）：超过 200 帧时直接以完整已提交事件 + 未丢头的新增量建流，不再循环要求快照。
        committed = committedMessages(record, state);
        if (bus.hasEvicted(record.gameId)) {
          fromBus = filterBusMessages(
            bus.replayFromSnapshot(record.gameId, state.seq),
            record,
            state,
            eventsBySeq,
          );
        } else {
          const replayable = bus.replay(record.gameId, 0) ?? [];
          fromBus = filterBusMessages(replayable, record, state, eventsBySeq).filter(
            (message) => !isCancelledThinking(message),
          );
        }
      } else if (snapshotRecovery) {
        const baseVersion = snapshotVersion ?? cursor;
        const stillBehindWindow =
          bus.hasEvicted(record.gameId) &&
          cursor < bus.oldestId(record.gameId) &&
          baseVersion < state.seq;
        if (stillBehindWindow) return sendSnapshotRequired(cursor);

        const allCommitted = committedMessages(record, state);
        for (const message of allCommitted) {
          if (message.type === 'done' && message.id <= baseVersion) {
            sentDoneIds.add(message.id);
          }
        }
        committed = allCommitted.filter((message) => message.id > baseVersion);
        const resumeSeq = Math.max(cursor, state.seq);
        fromBus = filterBusMessages(
          bus.replayFromSnapshot(
            record.gameId,
            resumeSeq,
            cursor > state.seq ? { includeDraftAt: cursor } : undefined,
          ),
          record,
          state,
          eventsBySeq,
        );
        // 第三次失败可能在超窗错误与取快照之间落盘。只取这个观察者已经获权的
        // 真实事件，补交计数，不重复送出已在快照里的原话或代发短句。
        if (!committed.some(triggersWarning) && !fromBus.some(triggersWarning)) {
          const first = allCommitted.find(triggersWarning);
          if (first && first.id <= baseVersion) {
            const { id, seat, phase, consecutive, speechSeq } = first;
            const notice = encodeSseFrame({
              type: 'degraded',
              id,
              seat,
              phase,
              consecutive,
              speechSeq,
            });
            // 不带 data 的 SSE 游标更新不会触发 onmessage，避免原生重连退回旧告警之后。
            const resume = Math.min(baseVersion, state.seq);
            stream.write(id < resume ? notice + 'id: ' + resume + '\n\n' : notice);
          }
        }
      } else {
        // 断线重连（Last-Event-ID 或普通游标）：早于有效窗口起点或断点草稿真缺头返回 SNAPSHOT_REQUIRED。
        let replayable = bus.replay(record.gameId, cursor, { committedSeq: state.seq });
        if (replayable === undefined) {
          // 断点本身已落盘为非发言事件（如引擎拒收 REJECTED 或 SPEECH_SKIPPED）时，
          // 旧序号残稿已作废；只要其后没有活跃缺头草稿，可直接从 cursor 之后续播新尝试。
          const committedAtCursor = eventsBySeq[cursor];
          const cursorIsDeadDraft =
            committedAtCursor !== undefined &&
            committedAtCursor.gameId === record.gameId &&
            !isSpeechEvent(committedAtCursor) &&
            cursor >= state.seq &&
            bus.activeEvictedMaxId(record.gameId) <= cursor;
          if (!cursorIsDeadDraft) return sendSnapshotRequired(cursor);
          replayable = bus.replayFromSnapshot(record.gameId, cursor);
        }

        fromBus = filterBusMessages(replayable, record, state, eventsBySeq);
        const hasSameIdDraft = fromBus.some(
          (message) => message.id === cursor && isDraftMessage(message),
        );
        const allCommitted = committedMessages(record, state);
        for (const message of allCommitted) {
          if (message.type === 'done' && message.id <= cursor) {
            sentDoneIds.add(message.id);
          }
        }
        committed = allCommitted.filter(
          (message) =>
            message.id > cursor ||
            (hasSameIdDraft && message.id === cursor && message.type === 'done'),
        );
      }

      const ordered = mergeOrdered(fromBus, committed);
      for (const message of ordered) {
        if (message.type === 'done') sentDoneIds.add(message.id);
        stream.write(encodeSseFrame(sanitizeOutboundMessage(message)));
      }

      if (bus.isEnded(record.gameId)) {
        stream.end();
        return reply.send(stream);
      }

      // 建流时已缺头的尝试不得再把后续实时残字发给未见过其头部的连接；
      // 直到该席位以新的 thinking 重开尝试或收到完整终稿 done 才解除压制。
      const suppressedHeadless = bus.headlessDraftAttempts(record.gameId);
      const unsubscribe = bus.subscribe(record.gameId, (message) => {
        if (!isStreamMessageVisible(message, record, state)) return;
        if (message.type === 'done') {
          suppressedHeadless.delete(`${message.id}:${message.seat}`);
          if (sentDoneIds.has(message.id)) return;
          sentDoneIds.add(message.id);
        } else if (message.type === 'thinking') {
          suppressedHeadless.delete(`${message.id}:${message.seat}`);
          if (sentDoneIds.has(message.id)) return;
        } else if (message.type === 'delta') {
          if (sentDoneIds.has(message.id)) return;
          const suppressedAttempt = suppressedHeadless.get(`${message.id}:${message.seat}`);
          if (
            suppressedAttempt !== undefined &&
            bus.currentAttemptOf(record.gameId, message.id, message.seat) === suppressedAttempt
          ) {
            return;
          }
        }
        stream.write(encodeSseFrame(sanitizeOutboundMessage(message)));
      });
      const endSubscription = bus.onEnd(record.gameId, () => {
        unsubscribe();
        endSubscription();
        stream.end();
      });

      // 客户端断开时清理订阅，避免对局结束后还挂着 listener。
      request.raw.on('close', () => {
        unsubscribe();
        endSubscription();
      });

      return reply.send(stream);
    },
  );
}
