import { expect, it } from 'vitest';

import { SEAT_IDS } from '@shared/domain';
import { project } from '@server/project';
import { nightTrace } from '../../fixtures/night';
import { sheriffSignupTrace, skipSheriffElection } from '../../fixtures/sheriff';

function sample(seed: number) {
  if (seed % 3 === 0) return nightTrace(seed);
  const signup = sheriffSignupTrace({ seed });
  if (seed % 3 === 1) return signup;
  const day = skipSheriffElection(signup.state);
  return { state: day.state, events: [...signup.events, ...day.events] };
}

it('AC-2 · 1000 个固定种子合法局面 × 9 席，角色字段只出现于本人，禁止泄漏发牌表', () => {
  let checked = 0;
  const phases = new Set<string>();
  for (let seed = 1; seed <= 1000; seed++) {
    const { state, events } = sample(seed);
    phases.add(state.phase);
    for (const observer of SEAT_IDS) {
      const ctx = project({ state, events, observer, pending: null });
      const real = state.seats.find((seat) => seat.seat === observer);
      const data = JSON.stringify(ctx);
      if (
        ctx.self.role !== real?.role ||
        data.match(/"role":/g)?.length !== 1 ||
        data.includes('"roles":') ||
        data.includes('"GAME_STARTED"')
      ) {
        throw new Error(`角色视野异常，seed=${seed} observer=${observer} phase=${state.phase}`);
      }
      checked++;
    }
  }
  expect(checked).toBe(9000);
  expect(phases).toEqual(new Set(['NIGHT_WOLVES', 'DAY_SHERIFF_SIGNUP', 'DAY_SPEECH']));
});
