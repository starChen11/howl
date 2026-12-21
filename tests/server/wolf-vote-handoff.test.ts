import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import { scriptedAgent } from '@server/ai/agent';
import { HttpInputChannel } from '@server/channels/http';
import { TurnGate, turnKey } from '@server/channels/turn';
import { VoiceGate } from '@server/channels/voice';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { nextActor, runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

afterEach(() => vi.useRealTimers());

/** 两名队友各选一人，1 号最后投。第一轮弃权能自然走到重投。 */
async function voteTable(phase: 'NIGHT_WOLVES' | 'NIGHT_WOLF_RUNOFF' | 'DAY_VOTE') {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  let game = await registry.createGame(session, { mode: 'slaughter-side', seed: 3, playerSeat: 1 });
  const initial = registry.stateOf(game);
  const submit = async (action: Action) => {
    const result = await registry.submit(session, game, action, registry.stateOf(game).seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    game = result.record;
  };
  if (phase === 'DAY_VOTE') {
    game = await registry.appendEvents(game, [
      {
        gameId: game.gameId,
        seq: initial.seq + 1,
        ts: Date.now(),
        visibleTo: 'public',
        type: 'PHASE_CHANGED',
        payload: { from: initial.phase, to: phase },
      },
    ]);
  } else {
    const wolves = initial.seats.filter((seat) => seat.role === 'wolf');
    const targets = initial.seats.filter((seat) => seat.role !== 'wolf');
    for (const { seat } of wolves) await submit({ type: 'WOLF_READY', seat, ts: Date.now() });
    const splitVote = async () => {
      for (const [i, { seat }] of wolves.filter((wolf) => wolf.seat !== 1).entries()) {
        const target = targets[i]?.seat;
        if (target === undefined) throw new Error('需要两个刀口');
        await submit({ type: 'WOLF_VOTE', seat, target, ts: Date.now(), confirmed: true });
      }
    };
    await splitVote();
    if (phase === 'NIGHT_WOLF_RUNOFF') {
      await submit({ type: 'WOLF_VOTE', seat: 1, target: 'abstain', ts: Date.now() });
      await splitVote();
    }
  }
  const state = registry.stateOf(game);
  expect(state.phase).toBe(phase);
  expect(nextActor(state)).toBe(1);
  return { registry, session, gameId: game.gameId, state };
}

describe('RFC-026 · 语音和真人时限', () => {
  it('播报期间路由已记下本人的选择，播完不再等失效回合的 ready', async () => {
    vi.useFakeTimers();
    const { registry, session, gameId, state } = await voteTable('DAY_VOTE');
    const input = new HttpInputChannel({ now: Date.now });
    const read = vi.spyOn(input, 'read');
    const voiceGate = new VoiceGate();
    const turnGate = new TurnGate({ pollMs: 10 });
    const key = turnKey(state.phase, state.day, 1);
    voiceGate.status('playing', 1);
    turnGate.report(key, 'blocked');
    const waiting = vi.spyOn(voiceGate, 'waitForPlayback');
    const finished = vi.fn();
    const run = runGame({
      registry,
      session,
      gameId,
      input,
      voiceGate,
      turnGate,
      decide: scriptedAgent,
      output: { emit() {}, async flush() {} },
      maxSteps: 1,
    }).then(finished);
    try {
      await vi.advanceTimersByTimeAsync(100);
      expect(waiting).toHaveBeenCalledOnce();
      const current = await registry.getGame(gameId);
      if (current === undefined) throw new Error('对局丢失');
      const cast = await registry.submit(
        session,
        current,
        { type: 'VOTE', seat: 1, target: 2, ts: Date.now() },
        state.seq,
      );
      if (!cast.ok) throw new Error(cast.code);
      expect(nextActor(registry.stateOf(cast.record))).not.toBe(1);
      voiceGate.status('played', 1);
      await vi.advanceTimersByTimeAsync(200);
      expect(finished).toHaveBeenCalledOnce();
      expect(read).not.toHaveBeenCalled();
      expect(turnGate.startedAtFor(key)).toBeNull();
    } finally {
      voiceGate.status('off');
      turnGate.report(key, 'ready');
      await vi.advanceTimersByTimeAsync(20);
      input.submit('');
      await vi.advanceTimersByTimeAsync(100);
      await run;
    }
  });

  it.each(['NIGHT_WOLVES', 'NIGHT_WOLF_RUNOFF', 'DAY_VOTE'] as const)(
    '%s 仍等弹窗，只有普通放逐还要等播报',
    async (phase) => {
      vi.useFakeTimers();
      const { registry, session, gameId, state } = await voteTable(phase);
      const input = new HttpInputChannel({ now: Date.now });
      const read = vi.spyOn(input, 'read');
      const voiceGate = new VoiceGate();
      const turnGate = new TurnGate({ pollMs: 10 });
      const key = turnKey(phase, state.day, 1);
      voiceGate.status('playing', 1);
      turnGate.report(key, 'blocked');
      const run = runGame({
        registry,
        session,
        gameId,
        input,
        voiceGate,
        turnGate,
        decide: scriptedAgent,
        output: { emit() {}, async flush() {} },
        phaseTimers: { ...DEFAULT_PHASE_TIMERS, wolfVoteMs: 6_000 },
        maxSteps: 1,
      });
      try {
        await vi.advanceTimersByTimeAsync(200);
        expect(read).not.toHaveBeenCalled();
        turnGate.report(key, 'ready');
        await vi.advanceTimersByTimeAsync(10);
        if (phase === 'DAY_VOTE') {
          expect(read).not.toHaveBeenCalled();
          voiceGate.status('played', 1);
          await vi.advanceTimersByTimeAsync(10);
          expect(read).toHaveBeenCalledOnce();
          return;
        }

        expect(read).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ seat: 1, timeoutMs: 6_000 }),
        );
        const started = turnGate.startedAtFor(key);
        expect(started).toBe(Date.now());
        await vi.advanceTimersByTimeAsync(5_000);
        voiceGate.status('playing', 1);
        await vi.advanceTimersByTimeAsync(999);
        expect((await registry.getGame(gameId))?.events.at(-1)?.seq).toBe(state.seq);
        await vi.advanceTimersByTimeAsync(1);
        const { record } = await run;
        const casts = record.events.filter(
          (event) => event.seq > state.seq && event.type === 'WOLF_VOTE_CAST',
        );
        expect(casts).toHaveLength(1);
        expect(casts[0]?.payload).toMatchObject({
          seat: 1,
          target: phase === 'NIGHT_WOLVES' ? 'abstain' : state.wolfRunoff?.[0],
          confirmed: true,
        });
      } finally {
        voiceGate.status('off');
        turnGate.report(key, 'ready');
        await vi.advanceTimersByTimeAsync(20);
        input.submit('');
        await vi.advanceTimersByTimeAsync(100);
        await run;
      }
    },
  );
});
