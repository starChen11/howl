import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';
import type { TruthView } from '@shared/truth';
import { spectatorView } from '../fixtures/player-views';
import { closeResults, deferred, poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const truth: TruthView = {
  seats: [{ seat: 2, role: 'wolf', roleLabel: '狼人', alive: true, actions: [] }],
  deaths: [],
  wolfVotes: [],
};
const hunter = { seat: 1, role: 'hunter', alive: false, personaId: null } as const;
const sheriff = { sheriffSeat: 1, badge: 'held' } as const;

function lastWords(change: Partial<ProjectedContext> = {}) {
  return spectatorView({
    day: 1,
    phase: 'DAY_LAST_WORDS',
    deadSeats: [1, 7],
    publicEvents: [],
    lastWords: {
      seats: [1, 7],
      spoken: [1],
      current: 7,
      selfSpoken: true,
      mode: 'first-night',
    },
    ...change,
  });
}

async function at(view: ProjectedContext, truthAvailable?: boolean) {
  let version = 1;
  const table = await tableAt('g', {
    version,
    view,
    ...(truthAvailable === undefined ? {} : { truthAvailable }),
  });
  const fetchTruth = vi.fn<ApiClient['truth']>(async () => truth);
  Object.assign(table.client, { truth: fetchTruth });
  return {
    fetchTruth,
    update: async (next: ProjectedContext, allowed: boolean) => {
      await table.update({ version: ++version, view: next, truthAvailable: allowed });
      closeResults();
    },
    unmount: table.unmount,
  };
}

const opener = () => screen.getByRole('button', { name: '打开真相视图' });
const dialog = () => screen.queryByRole('dialog', { name: '真相视图' });
function expectLocked() {
  expect(screen.queryByRole('button', { name: /真相视图/ })).toBeNull();
  expect(dialog()).toBeNull();
  expect(screen.queryByText(/2 号：狼人/)).toBeNull();
}

async function open() {
  expect(opener().getAttribute('aria-pressed')).toBe('false');
  await act(async () => {
    fireEvent.click(opener());
  });
}

describe('RFC-013 AC-12 · 出局后仍有决定（C-445）', () => {
  it('7 号等自己的遗言时没有入口，交完后才可主动查看', async () => {
    const self = { ...spectatorView().self, seat: 7 } as const;
    const view = lastWords({
      self,
      lastWords: { seats: [1, 7], spoken: [], current: 1, selfSpoken: false, mode: 'first-night' },
    });
    const { update, fetchTruth } = await at(view, false);
    expectLocked();
    await update(
      lastWords({
        self,
        pending: 'last-words',
        lastWords: {
          seats: [1, 7],
          spoken: [1],
          current: 7,
          selfSpoken: false,
          mode: 'first-night',
        },
      }),
      false,
    );
    expect(screen.getByRole('textbox')).toBeTruthy();
    expectLocked();
    await update(spectatorView({ self, deadSeats: [1, 7] }), true);
    expect(fetchTruth).not.toHaveBeenCalled();
    await open();
    expect(dialog()).toBeTruthy();
  });

  it.each(['猎人', '警长'])('%s 说完后等 7 号，刷新也不能先看身份再决定', async (role) => {
    const shooting = role === '猎人';
    const player = shooting ? { self: hunter } : sheriff;
    const waiting = lastWords(player);
    const first = await at(waiting, false);
    expectLocked();
    first.unmount();
    const { update, fetchTruth } = await at(waiting, false);
    expectLocked();
    await update(
      spectatorView({
        ...player,
        phase: shooting ? 'NIGHT' : 'DAY_BADGE_TRANSFER',
        pending: shooting ? 'shoot' : 'badge-transfer',
        legalTargets: [2, 3],
      }),
      false,
    );
    expect(screen.getByRole('button', { name: shooting ? '不开枪' : '撕掉警徽' })).toBeTruthy();
    expectLocked();
    await update(spectatorView(shooting ? player : { sheriffSeat: 2, badge: 'held' }), true);
    expect(fetchTruth).not.toHaveBeenCalled();
    await open();
    expect(screen.getByText(/2 号：狼人/)).toBeTruthy();
    expect(fetchTruth).toHaveBeenCalledExactlyOnceWith('g');
  });

  it.each(['中毒猎人', '村民'])('%s 说完即可主动查看，不必等另一席遗言', async (role) => {
    const view = lastWords(role === '中毒猎人' ? { self: hunter } : {});
    const { fetchTruth } = await at(view, true);
    expect(fetchTruth).not.toHaveBeenCalled();
    await open();
    expect(dialog()).toBeTruthy();
    expect(fetchTruth).toHaveBeenCalledTimes(1);
  });

  it('旧响应缺少许可时，不能靠空闲的 pending 判断猎人已经交枪', async () => {
    await at(lastWords({ self: hunter }));
    expectLocked();
  });

  it('已经打开时许可撤回，立即清空，再次许可也不自动开启', async () => {
    const view = spectatorView();
    const { update, fetchTruth } = await at(view, true);
    await open();
    expect(dialog()).toBeTruthy();
    await update(view, false);
    expectLocked();
    await update(view, true);
    expect(dialog()).toBeNull();
    expect(opener().getAttribute('aria-pressed')).toBe('false');
    expect(fetchTruth).toHaveBeenCalledTimes(1);
  });

  it('重新许可后主动查看，前次迟到的返回不能代替本次请求', async () => {
    const view = spectatorView();
    const { update, fetchTruth } = await at(view, true);
    const first = deferred<TruthView>();
    const second = deferred<TruthView>();
    fetchTruth.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await open();
    await update(view, false);
    expectLocked();
    await update(view, true);
    await open();
    first.resolve(truth);
    await poll(0);
    expect(dialog()).toBeNull();
    second.resolve(truth);
    await poll(0);
    expect(dialog()).toBeTruthy();
    expect(fetchTruth).toHaveBeenCalledTimes(2);
  });

  it('403 返回 null 时开关复位，不展示真相，不随轮询反复请求', async () => {
    const { fetchTruth } = await at(spectatorView(), true);
    fetchTruth.mockResolvedValueOnce(null);
    await open();
    await poll(450);
    expect(dialog()).toBeNull();
    expect(opener().getAttribute('aria-pressed')).toBe('false');
    expect(fetchTruth).toHaveBeenCalledTimes(1);
    await open();
    expect(dialog()).toBeTruthy();
  });

  it('等待返回时可以取消，迟到的结果不能在下次断网时显示', async () => {
    const { fetchTruth } = await at(spectatorView(), true);
    const response = deferred<TruthView>();
    fetchTruth.mockReturnValueOnce(response.promise).mockRejectedValueOnce(new Error('断网'));
    await open();
    const cancel = screen.getByRole('button', { name: '取消加载真相视图' });
    expect(cancel.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(cancel);
    response.resolve(truth);
    await poll(0);
    await open();
    expect(dialog()).toBeNull();
    expect(opener().getAttribute('aria-pressed')).toBe('false');
    expect(fetchTruth).toHaveBeenCalledTimes(2);
  });
});
