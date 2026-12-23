import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';

import { callsOf } from '../llm/usage';
import type { GameRecord } from '../store/game-registry';

/** 同局中断重入时，读到哪条消息取决于请求时的投影，和稍后是否发言是两件事。 */
export function restoreWolfChat(
  initial: GameRecord,
  day: number,
  aiWolves: readonly SeatId[],
  model: boolean,
) {
  const seenThrough: Record<number, number> = {};
  let openingEnd: number | undefined;
  const nightStart = initial.events.reduce(
    (seq, e) => (e.type === 'PHASE_CHANGED' ? e.seq : seq),
    0,
  );
  let needsOpinion = model;
  const failedOpening = new Set<number>();
  for (const event of initial.events) {
    if (event.seq <= nightStart) continue;
    if (needsOpinion && event.type === 'DEGRADED') {
      const { seat, phase, chatSeenThrough } = event.payload as GameEventMap['DEGRADED'];
      if (phase === 'NIGHT_WOLF_CHAT') {
        failedOpening.add(seat);
        // 故障记录落盘之前，队友可能已经改口。旧存档缺少快照版本时优先补读。
        if (chatSeenThrough !== undefined && chatSeenThrough < event.seq)
          seenThrough[seat] = chatSeenThrough;
      }
    }
    if (event.type !== 'WOLF_CHAT_POSTED') continue;
    const { seat, text } = event.payload as GameEventMap['WOLF_CHAT_POSTED'];
    if (!aiWolves.includes(seat)) continue;
    if (text.trim()) {
      needsOpinion = false;
      failedOpening.delete(seat);
    }
  }

  // 同文被过滤、选择准备等情况不会产生聊天事件。逐次调用记录只在服务端保存，
  // 同一局的 /play 重入时仍在，随对局释放。无调用记录的旧局不推测已读位置。
  if (model) {
    const firstRequest: Partial<Record<SeatId, number>> = {};
    for (const call of callsOf(initial.gameId)) {
      if (
        call.phase !== 'NIGHT' ||
        call.day !== day ||
        call.seq < nightStart ||
        call.seq > initial.events.length ||
        !aiWolves.includes(call.seat)
      )
        continue;
      // 开场每席一次。首个新版本的后续决定已经越过开场，即便开场只选了准备，
      // 本次回复也是跟聊。HTTP 重试和同轮改选的版本相同，不提前结束开场。
      const first = firstRequest[call.seat];
      if (first === undefined) firstRequest[call.seat] = call.seq;
      else if (call.seq > first) openingEnd ??= call.seq;
      seenThrough[call.seat] = Math.max(seenThrough[call.seat] ?? 0, call.seq);
    }
  }
  return { nightStart, openingEnd, seenThrough, needsOpinion, failedOpening };
}
