import { isSpeechEvent, type EventEnvelope } from '@shared/events';
import type { StreamMessage } from '@shared/stream';
import { isVisibleTo } from '@shared/visibility';

import { degradationConsecutiveBySeq } from '../ai/decision-outcome';
import { resolveSpeechSources } from '../project/speech-source';
import type { GameRecord, GameRegistry } from '../store/game-registry';

/**
 * 核验一条流消息对当前观察者是否可见（复用引擎唯一可见性判定 `isVisibleTo`）。
 *
 * - 已落盘的 `DEGRADED` 按事件本身的可见性核对；
 * - 未落盘但带 `phase` 的实时 `degraded` 同样按原阶段核对，防止私密故障越权；
 * - 未带 `phase` 且未落盘的旧测试夹具消息按原行为放行。
 */
export function isStreamMessageVisible(
  message: StreamMessage,
  record: GameRecord,
  state: ReturnType<GameRegistry['stateOf']>,
  eventsBySeq?: Readonly<Record<number, EventEnvelope>>,
): boolean {
  if (message.type !== 'degraded') return true;
  const fault =
    eventsBySeq !== undefined
      ? eventsBySeq[message.id]
      : record.events.find((event) => event.seq === message.id);
  if (fault !== undefined && fault.type === 'DEGRADED') {
    return isVisibleTo(fault, record.playerSeat, state);
  }
  if (message.phase === undefined) return true;
  const synthetic = {
    gameId: record.gameId,
    seq: message.id,
    ts: 0,
    type: 'DEGRADED',
    visibleTo: 'public',
    payload: { seat: message.seat, phase: message.phase },
  } as EventEnvelope;
  try {
    return isVisibleTo(synthetic, record.playerSeat, state);
  } catch {
    return false;
  }
}

/**
 * 把已提交事件转成流消息（RFC-010 §2.2 / §2.5）。
 *
 * - 只处理同局事件，忽略错误局号；
 * - 来源先由 `resolveSpeechSources` 按同局完整前缀核实，再把可信
 *   `speechSource` 与降级关联 `speechSeq` 带到 `done` / `degraded`；
 * - 权限复用 `isVisibleTo` 的有效可见范围（旧记录误标公开的私密降级也不会漏出）；
 * - 连续降级计数来自服务端决策结果账本，按观察者可见的最终结果计算。
 */
export function committedMessages(
  record: GameRecord,
  state: ReturnType<GameRegistry['stateOf']>,
): StreamMessage[] {
  const messages: StreamMessage[] = [];
  const consecutiveByDegraded = degradationConsecutiveBySeq(record, record.playerSeat, state);

  // 投影和可见性都以本局状态为准。在来源配对之前隔离其他局的同序号事件。
  const events = record.events.filter((event) => event.gameId === state.gameId);
  for (const event of resolveSpeechSources(events)) {
    if (!isVisibleTo(event, record.playerSeat, state)) continue;
    const payload = event.payload as {
      seat?: number;
      text?: string;
      reason?: string;
      phase?: string;
      fallbackText?: string;
      speechSource?: 'speaker' | 'system' | 'uncertain';
      speechSeq?: number;
    };
    const seat = (payload.seat ?? record.playerSeat) as never;

    if (isSpeechEvent(event)) {
      messages.push({
        type: 'done',
        id: event.seq,
        seat,
        text: payload.text ?? '',
        ...(payload.speechSource === undefined ? {} : { speechSource: payload.speechSource }),
      });
    } else if (event.type === 'DEGRADED') {
      const consecutive = consecutiveByDegraded[event.seq];
      const speechSeq =
        typeof payload.speechSeq === 'number' &&
        Number.isInteger(payload.speechSeq) &&
        payload.speechSeq > 0
          ? payload.speechSeq
          : undefined;
      messages.push({
        type: 'degraded',
        id: event.seq,
        seat,
        ...(payload.reason === undefined ? {} : { reason: payload.reason }),
        ...(payload.phase === undefined ? {} : { phase: payload.phase }),
        ...(payload.fallbackText === undefined ? {} : { fallbackText: payload.fallbackText }),
        ...(speechSeq === undefined ? {} : { speechSeq }),
        ...(consecutive === undefined ? {} : { consecutive }),
      });
    }
  }

  return messages;
}
