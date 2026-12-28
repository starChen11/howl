import { CHARACTER_IDS, type CharacterId } from '@shared/characters';
import { SEAT_IDS, type SeatId } from '@shared/domain';

/** Mulberry32 确定性伪随机数生成器（纯函数，无全局状态）。 */
function mulberry32(seed: number): () => number {
  let state = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * 按对局 `seed` 确定性洗牌 9 位原创萌系角色并映射到 1..9 号席位。
 *
 * 签名刻意只接收 `seed: number`：物理上杜绝读取任何身份、座位归属或私有状态。
 */
export function characterIdsBySeat(seed: number): Readonly<Record<SeatId, CharacterId>> {
  const normalized = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const pool = [...CHARACTER_IDS];
  const next = mulberry32(normalized);

  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    const current = pool[index] as CharacterId;
    pool[index] = pool[swap] as CharacterId;
    pool[swap] = current;
  }

  const assigned = {} as Record<SeatId, CharacterId>;
  SEAT_IDS.forEach((seat, index) => {
    assigned[seat] = pool[index] as CharacterId;
  });
  return assigned;
}
