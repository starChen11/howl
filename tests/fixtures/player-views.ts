import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';

export function hunterView(): ProjectedContext {
  return {
    self: { seat: 1, role: 'hunter', alive: false, personaId: null },
    phase: 'NIGHT',
    day: 1,
    aliveSeats: [2, 3],
    deadSeats: [1],
    publicEvents: [],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: true,
      knownKillTarget: null,
    },
    legalTargets: [2, 3],
    pending: 'shoot',
  } as ProjectedContext;
}

export function spectatorView(partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: false, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [2, 3],
    deadSeats: [1],
    publicEvents: [
      {
        gameId: 'g',
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
      } as never,
    ],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: null,
    ...partial,
  } as ProjectedContext;
}

export function spectatorClient(ctx: ProjectedContext) {
  const calls = { submits: 0, drafts: 0, truth: 0 };
  const client = {
    game: async () => ({ version: 5, view: ctx }),
    openStream: () => () => undefined,
    draft: async () => {
      calls.drafts += 1;
    },
    submit: async () => {
      calls.submits += 1;
      return { ok: true as const };
    },
    replay: async () => null,
    truth: async () => {
      calls.truth += 1;
      return {
        seats: [
          { seat: 1, role: 'villager', roleLabel: '村民', alive: false, actions: [] },
          { seat: 2, role: 'wolf', roleLabel: '狼人', alive: true, actions: ['袭击了 1 号'] },
        ],
        deaths: [{ seat: 1, day: 2, cause: 'wolf' }],
        wolfVotes: [{ day: 1, votes: [{ seat: 2, target: 1 }] }],
      };
    },
  } as unknown as ApiClient;
  return { client, calls };
}
