import { expect, it } from 'vitest';
import { replayForRead } from '@server/replay/normalize';
import type { GameRecord } from '@server/store/game-registry';
import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';
import { finishedGame } from '../fixtures/finished-replay';

async function releasedArchive() {
  const { registry, record } = await finishedGame();
  await registry.release(record.gameId);
  const saved = await registry.getGame(record.gameId);
  const base = saved && saved.events.length === 0 ? replayForRead(saved) : undefined;
  if (!saved || !base) throw new Error('缺少已释放归档');
  expect(saved.events).toHaveLength(0);
  expect(saved.playerSeat).toBe(1);
  return { saved, base };
}

function withoutPlayerSeat(base: ReplaySnapshot): ReplaySnapshot {
  const snapshot = structuredClone(base);
  delete snapshot.playerSeat;
  return snapshot;
}

function readLegacy(saved: GameRecord, playerSeat: SeatId, snapshot: ReplaySnapshot) {
  const input: GameRecord = { ...saved, playerSeat, snapshot };
  const beforeInput = structuredClone(input);
  const beforeSnapshot = structuredClone(snapshot);
  const result = replayForRead(input);
  expect(snapshot).toStrictEqual(beforeSnapshot);
  expect(input).toStrictEqual(beforeInput);
  if (!result) throw new Error('缺少已释放归档');
  return result;
}

it('无事件旧档快照座位相同、冲突或缺省时均返回本局真人 1 号', async () => {
  const { saved, base } = await releasedArchive();
  const same: ReplaySnapshot = { ...base, playerSeat: 1 };
  const conflict: ReplaySnapshot = { ...base, playerSeat: 2 };
  const missing = withoutPlayerSeat(base);
  expect(Object.hasOwn(missing, 'playerSeat')).toBe(false);

  for (const snapshot of [same, conflict, missing]) {
    const out = readLegacy(saved, 1, snapshot);
    expect(out.playerSeat).toBe(1);
    expect(out.seats).toEqual(base.seats);
  }

  expect(same.playerSeat).toBe(1);
  expect(conflict.playerSeat).toBe(2);
  expect(Object.hasOwn(missing, 'playerSeat')).toBe(false);
});

it('无事件旧档本局真人 6 号而快照填 1 号时返回 6 号', async () => {
  const { saved, base } = await releasedArchive();
  const stale: ReplaySnapshot = { ...base, playerSeat: 1 };
  const out = readLegacy(saved, 6, stale);
  expect(out.playerSeat).toBe(6);
  expect(out.seats).toEqual(base.seats);
  expect(stale.playerSeat).toBe(1);
});
