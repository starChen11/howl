import type { GameRecord, GameRegistry, SessionRecord } from '@server/store/game-registry';

import { skipSheriffElectionInRegistry } from './sheriff';

/**
 * 把 seed 15 的首夜走完（狼聊 → 准备 → 刀/查/药、全员不上警并跳过遗言），
 * 推进到 `DAY_SPEECH`。RFC-011 的 timer / TurnGate 回归测试用。
 */
export async function advanceToDaySpeech(
  registry: GameRegistry,
  session: SessionRecord,
  initial: GameRecord,
): Promise<GameRecord> {
  let current = initial;
  const stateOf = () => registry.stateOf(current);

  while (stateOf().phase === 'NIGHT_WOLF_CHAT') {
    const state = stateOf();
    const wolf = state.seats.find(
      (seat) =>
        seat.alive &&
        seat.role === 'wolf' &&
        !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    const result = await registry.submit(
      session,
      current,
      { type: 'WOLF_CHAT', ts: Date.now(), seat: wolf, text: '' } as never,
      state.seq,
    );
    if (!result.ok) break;
    current = result.record;
  }

  for (let guard = 0; guard < 12; guard += 1) {
    const state = stateOf();
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) => seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    const result = await registry.submit(
      session,
      current,
      { type: 'WOLF_READY', ts: Date.now(), seat: wolf } as never,
      state.seq,
    );
    if (!result.ok) break;
    current = result.record;
  }

  for (const type of ['WOLF_KILL', 'SEER_CHECK', 'WITCH_ACT'] as const) {
    const state = stateOf();
    if (state.phase === 'DAY_SPEECH') break;
    const actor =
      type === 'WOLF_KILL'
        ? state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat
        : type === 'SEER_CHECK'
          ? state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat
          : state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
    if (actor === undefined) break;
    const action =
      type === 'WITCH_ACT'
        ? { type, ts: Date.now(), seat: actor, potion: 'none' }
        : {
            type,
            ts: Date.now(),
            seat: actor,
            target: state.seats.find((seat) => seat.alive && seat.seat !== actor)?.seat,
          };
    const result = await registry.submit(session, current, action as never, state.seq);
    if (!result.ok) break;
    current = result.record;
  }

  return skipSheriffElectionInRegistry(registry, session, current);
}
