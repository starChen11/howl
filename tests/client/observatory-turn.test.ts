import { describe, expect, it } from 'vitest';
import { presentTurn } from '@client/board-presentation';
import { buildBoard } from '@client/game-state';
import { announcementsFrom } from '@client/voice';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext, SheriffElectionView } from '@shared/project';
import { hunterView, spectatorView } from '../fixtures/player-views';

const player = spectatorView({
  self: { seat: 1, role: 'villager', alive: true, personaId: null },
  aliveSeats: [1, 2, 3],
  deadSeats: [],
  publicEvents: [],
});

function turn(ctx: ProjectedContext, remaining: number | null = 20, blockingOpen = false) {
  return presentTurn(
    buildBoard(ctx),
    ctx,
    { active: false, current: null, blocksTurn: false, pendingCount: 0 },
    { ballot: null, deciding: ctx.pending !== null, blockingOpen, remaining },
  );
}

function election(phase: SheriffElectionView['phase']): SheriffElectionView {
  return {
    phase,
    candidates: [1, 2],
    voters: [3],
    withdrawn: [],
    signups: [],
    runoff: [],
    isCandidate: true,
    isVoter: false,
  };
}

describe('查手账期间的轮次与读屏提示', () => {
  it('开枪只取本人当前决定，已出局仍可选择，阻塞和到期不催促', () => {
    const hunter = hunterView();
    expect(turn(hunter)).toMatchObject({ caption: '请决定是否开枪', notice: '请决定是否开枪' });
    expect(turn({ ...hunter, pending: null }).caption).toBeUndefined();
    expect(turn(hunter, 10, true).caption).toBeUndefined();
    expect(turn(hunter, 0).caption).toBe('正在结算');
  });
  it('同时上警不要求 pending 指向自己，已表态则不再提示', () => {
    const ctx = { ...player, phase: 'DAY_SHERIFF_SIGNUP', sheriff: election('signup') } as const;
    expect(turn(ctx, null)).toMatchObject({ caption: '请决定是否上警', notice: '请决定是否上警' });
    for (const run of [true, false]) {
      expect(
        turn({ ...ctx, sheriff: { ...ctx.sheriff, signups: [{ seat: 1, run }] } }).caption,
      ).toBeUndefined();
    }
  });
  it('退水仅提示还没表态的候选人，选择不退水也是已表态', () => {
    const ctx = {
      ...player,
      phase: 'DAY_SHERIFF_WITHDRAW',
      sheriff: election('withdraw'),
    } as const;
    expect(turn(ctx).caption).toBe('请决定是否退水');
    expect(turn({ ...ctx, sheriff: { ...ctx.sheriff, candidates: [2] } }).caption).toBeUndefined();
    for (const withdraw of [true, false]) {
      expect(
        turn({
          ...ctx,
          publicEvents: [
            {
              gameId: 'g',
              seq: 1,
              ts: 0,
              visibleTo: 'public',
              type: 'SHERIFF_WITHDRAWN',
              payload: { seat: 1, withdraw },
            },
          ],
        }).caption,
      ).toBeUndefined();
    }
  });
  it('定序与移交只向能作决定的警长提示，移交没有目标仍可撕徽', () => {
    const order: ProjectedContext = {
      ...player,
      phase: 'DAY_SHERIFF_ORDER',
      sheriffSeat: 1,
      sheriffOrderOptions: [{ startSeat: 2, direction: 'clockwise' }],
    };
    expect(turn(order).caption).toBe('请选择发言顺序');
    expect(turn({ ...order, sheriffSeat: 3 }).caption).toBeUndefined();
    expect(turn({ ...order, sheriffOrderOptions: [] }).caption).toBeUndefined();
    const badge = spectatorView({ phase: 'DAY_BADGE_TRANSFER', sheriffSeat: 1 });
    expect(turn(badge).caption).toBe('请处理警徽');
    expect(turn({ ...badge, sheriffSeat: 2 }).caption).toBeUndefined();
  });
});

describe('CR-032 / RFC-036 AC-4 · 系统代发与存疑不触发播报高亮或席位跟随', () => {
  const ev = (
    seq: number,
    seat: number,
    text: string,
    speechSource: 'speaker' | 'system' | 'uncertain',
  ): EventEnvelope => ({
    gameId: 'g',
    seq,
    ts: seq,
    type: 'SPEECH',
    visibleTo: 'public',
    payload: { seat, text, speechSource },
  });

  it('仅有系统代发与存疑发言时队列为空，席位不进入播报高亮或跟随', () => {
    const ctx: ProjectedContext = {
      ...player,
      phase: 'DAY_VOTE',
      pending: 'vote',
      publicEvents: [ev(2, 2, '我先过。', 'system'), ev(3, 3, '我先过。', 'uncertain')],
    };
    const queue = announcementsFrom(ctx, ctx.self.seat, 'g');
    expect(queue).toEqual([]);
    const presented = presentTurn(
      buildBoard(ctx),
      ctx,
      { active: false, current: null, blocksTurn: false, pendingCount: 0 },
      { ballot: null, deciding: true, blockingOpen: false, remaining: 20 },
    );
    expect(
      presented.seats.some((seat) => seat.speaking || ('cue' in seat && seat.cue === 'playing')),
    ).toBe(false);
  });

  it('混排时只有真实原话进入舞台并触发播报高亮，代发席位保持非播报态', () => {
    const ctx: ProjectedContext = {
      ...player,
      phase: 'DAY_VOTE',
      pending: 'vote',
      publicEvents: [ev(2, 2, '我先过。', 'system'), ev(3, 3, '【系统代发】我先过。', 'speaker')],
    };
    const queue = announcementsFrom(ctx, ctx.self.seat, 'g');
    expect(queue.map((item) => item.seat)).toEqual([3]);
    const current = queue[0] ?? null;
    const presented = presentTurn(
      buildBoard(ctx),
      ctx,
      { active: current !== null, current, blocksTurn: true, pendingCount: 0 },
      { ballot: null, deciding: true, blockingOpen: false, remaining: 20 },
    );
    expect(presented.seats.find((seat) => seat.seat === 2)?.speaking).toBe(false);
    const quiet = presented.seats.find((seat) => seat.seat === 2);
    expect(quiet).toBeDefined();
    expect(quiet && 'cue' in quiet ? quiet.cue : undefined).toBeUndefined();
    expect(presented.seats.find((seat) => seat.seat === 3)).toMatchObject({
      speaking: true,
      cue: 'playing',
    });
  });
});
