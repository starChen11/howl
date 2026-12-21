import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';

/**
 * RFC-012 AC-27 · RUL-22 的界面状态：计时归零不是死画面。
 *
 * 服务端到点硬结算由 `tests/server/playtest-regressions.test.ts` 覆盖；
 * 这里锁「时间到，正在结算…」与 3 秒宽限后的「刷新状态」入口。
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function view(): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [1, 2, 3],
    deadSeats: [],
    publicEvents: [],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [2, 3],
    pending: null,
  } as ProjectedContext;
}

function client(): ApiClient {
  return {
    game: async () => ({
      version: 10,
      view: view(),
      timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 0 },
    }),
    openStream: () => () => undefined,
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
    replay: async () => null,
    resume: async () => ({ started: false }),
  } as unknown as ApiClient;
}

describe('AC-27 · 到点硬结算的界面状态', () => {
  it('刷新入口在 3 秒宽限届满时才出现', async () => {
    vi.useFakeTimers();
    await act(async () => {
      render(<App gameId="g" client={client()} />);
    });
    const jump = async (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await jump(2999);
    const refresh = () => screen.queryByRole('button', { name: '刷新状态' });
    expect(screen.getByText(/时间到，正在/)).toBeTruthy();
    expect(refresh()).toBeNull();
    await jump(1);
    expect(refresh()).toBeTruthy();
  });
  it('计时归零显示正在结算，宽限后出现「刷新状态」', async () => {
    render(<App gameId="g" client={client()} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(await screen.findByText(/时间到，正在/)).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: '刷新状态' }, { timeout: 5_000 }),
    ).toBeTruthy();
  }, 8_000);
});
