import { isSpeechEvent } from '@shared/events';
import type { StreamMessage } from '@shared/stream';
import { isVisibleTo } from '@shared/visibility';

import { degradationConsecutiveBySeq } from '../ai/decision-outcome';
import { resolveSpeechSources } from '../project/speech-source';
import type { GameRecord, GameRegistry } from '../store/game-registry';

/**
 * 把已提交事件转成流消息（RFC-010 §2.2 / §2.5）。
 *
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

  for (const event of resolveSpeechSources(record.events)) {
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
      messages.push({
        type: 'degraded',
        id: event.seq,
        seat,
        ...(payload.reason === undefined ? {} : { reason: payload.reason }),
        ...(payload.phase === undefined ? {} : { phase: payload.phase }),
        ...(payload.fallbackText === undefined ? {} : { fallbackText: payload.fallbackText }),
        ...(payload.speechSeq === undefined ? {} : { speechSeq: payload.speechSeq }),
        ...(consecutive === undefined ? {} : { consecutive }),
      });
    }
  }

  return messages;
}
