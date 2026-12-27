import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, it, expect } from 'vitest';

import { ReplayPage } from '@client/pages/ReplayPage';
import type { ReplaySnapshot } from '@shared/replay';

afterEach(cleanup);
const base = {
  gameId: 'g',
  seed: 3,
  finishedAt: 42,
  result: 'good',
  winCondition: '狼人全部出局',
  seats: [2, 4, 5].map((seat) => ({
    seat,
    role: 'villager',
    roleLabel: '村民',
    alive: true,
    personaId: null,
    personaLabel: null,
  })),
  timeline: [
    { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
    {
      seq: 2,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '5 号发言：先听 4 号的解释。',
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 5, text: '先听 4 号的解释。' },
    },
    { seq: 3, day: 1, phase: 'DAY_SPEECH', text: '4 号弃权发言' },
    { seq: 4, day: 1, phase: 'DAY_VOTE', text: '4 号投 5 号' },
    { seq: 5, day: 1, phase: 'DAY_LYNCH', text: '5 号出局（被放逐）' },
    { seq: 6, day: 1, phase: 'FINISHED', text: '对局结束：狼人全部出局' },
  ],
  thoughts: [],
  degraded: [],
} satisfies ReplaySnapshot;

it('RFC-037 · 观察者不能把系统公告、跳过、投票或死讯变成自己的原话', async () => {
  const user = userEvent.setup();
  render(<ReplayPage snapshot={base} initialCurtainOpen={false} onRestart={() => undefined} />);
  const tl = screen.getByRole('region', { name: '复盘时间线' });
  const compare = screen.getByRole('region', { name: '发言与内心 OS 对照' });
  const all = () =>
    [...tl.querySelectorAll('[data-replay-seq]')].map((node) => [
      node.getAttribute('data-replay-seq'),
      node.textContent,
    ]);
  const before = all();
  for (const seat of [4, 2]) {
    await user.click(within(compare).getByRole('button', { name: '视角 ' + seat + '号' }));
    for (const entry of base.timeline.filter((item) => item.seq !== 2)) {
      await user.click(within(tl).getByRole('button', { name: entry.text }));
      expect(compare.querySelector('.os-compare')).toBeNull();
    }
    await user.click(within(tl).getByRole('button', { name: '5 号发言：先听 4 号的解释。' }));
    const card = within(compare).getByRole('article', { name: /5 号.*发言与内心 OS 对照/ });
    expect(card.textContent).toContain('先听 4 号的解释。');
    expect(all()).toEqual(before);
  }
});
