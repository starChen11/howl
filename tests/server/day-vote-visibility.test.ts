import { describe, expect, it } from 'vitest';

import { defaultPendingForViewer, playerCanCastDayVote } from '@server/routes/games';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';

describe('RFC-026 · 白天投票候选不依赖 nextActor', () => {
  it('存活未投票的 3/7 号在轮到自己之前就有投票权', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    state.seats = state.seats.map((seat) => ({ ...seat, isPlayer: seat.seat === 3 }));

    expect(state.phase).toBe('DAY_VOTE');
    expect(playerCanCastDayVote(state, 3)).toBe(true);
    expect(playerCanCastDayVote(state, 7)).toBe(true);
    expect(defaultPendingForViewer(state, 3, 1)).toBe('vote');
    state.votes = [{ seat: 3, target: 'abstain' }];
    expect(playerCanCastDayVote(state, 3)).toBe(false);
    expect(defaultPendingForViewer(state, 3, 1)).toBeNull();
    state.phase = 'DAY_SPEECH';
    expect(playerCanCastDayVote(state, 7)).toBe(false);
    expect(defaultPendingForViewer(state, 7, 1)).toBeNull();
  });
});
