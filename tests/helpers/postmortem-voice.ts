import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot } from '@shared/replay';

/** RFC-031 客户端测试共用的快照 / 假 ask，避免两个测试文件各复制一份。 */

export type Ask = (body: PostmortemRequest) => Promise<PostmortemResponse>;
export type VoiceAudio = (seat: number, text: string) => Promise<Blob | null>;

export const snapshot = {
  gameId: 'g',
  seed: 1,
  finishedAt: 0,
  result: 'good',
  winCondition: 'all-wolves-dead',
  playerSeat: 1,
  timeline: [],
  seats: Array.from({ length: 9 }, (_, index) => ({
    seat: index + 1,
    role: index === 1 ? 'wolf' : 'villager',
    roleLabel: index === 1 ? '狼人' : '村民',
    personaId: null,
    personaLabel: null,
    alive: true,
  })),
  thoughts: [],
  degraded: [],
} as unknown as ReplaySnapshot;

export function gameView(partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'seer', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [1, 2, 3],
    deadSeats: [],
    publicEvents: [
      {
        gameId: 'g',
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 2, diedLastNight: [], speechStartSeat: 1 },
      } as never,
    ],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [{ day: 1, target: 2, result: 'wolf' }],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [2, 3],
    pending: 'speak',
    ...partial,
  } as ProjectedContext;
}

export function makeAsk(): Ask {
  return async (body) => {
    if (body.kind === 'questions') return { kind: 'questions', questions: [] };
    if (body.kind === 'answer') return { kind: 'answer', text: `回答 ${body.target} 号` };
    if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
    return { kind: 'speech', text: '感想' };
  };
}

export async function askAsPlayer(
  user: ReturnType<typeof userEvent.setup>,
  target: number,
  question = '你为何投我？',
): Promise<void> {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${target} 号`) }));
  await user.type(screen.getByLabelText('拷问内容'), question);
  await user.click(screen.getByRole('button', { name: '提问' }));
}
