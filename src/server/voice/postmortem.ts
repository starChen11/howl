import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';

import { characterLine, type VoiceLine } from './line';

export type PostmortemVoiceResult =
  { ok: true; request: VoiceLine } | { ok: false; status: 400; message: string };

/** 终局事件释放后，仍能从复盘立绘使用的同一份快照恢复声线。 */
export function postmortemVoiceRequest(input: {
  snapshot: ReplaySnapshot;
  recordPlayerSeat: number;
  seat: number;
  text: string;
}): PostmortemVoiceResult {
  const { snapshot, seat, text } = input;
  if (snapshot.seats.length !== 9 || !Number.isFinite(snapshot.seed)) {
    return { ok: false, status: 400, message: '赛后快照的座位不完整' };
  }
  if (
    seat === (snapshot.playerSeat ?? input.recordPlayerSeat) ||
    !snapshot.seats.some((entry) => entry.seat === seat)
  ) {
    return { ok: false, status: 400, message: '赛后语音只能使用本局 AI 席位' };
  }
  return { ok: true, request: characterLine(snapshot.seed, seat as SeatId, text, 'POSTMORTEM') };
}
