import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';

/**
 * RFC-012 AC-19 · App → `api.turnStatus` 的客户端接线（C-283）。
 *
 * 只测服务端 TurnGate 会假绿：删掉 App 的 `turnStatus` 调用后，unit + client 全绿，
 * 但玩家的 120 秒会在语音 / 关键结果弹窗还挡着的时候开始流失（RUL-23）。
 */

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'speechSynthesis');
  Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
});

function view(partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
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
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [2, 3],
    pending: 'speak',
    ...partial,
  } as ProjectedContext;
}

function fakeClient(
  initial: ProjectedContext,
  timer?: { totalSeconds: number; remainingSeconds: number },
) {
  let current = initial;
  const turnCalls: string[] = [];
  const client = {
    game: async () => ({ version: 10, view: current, timer }),
    openStream: () => () => undefined,
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
    replay: async () => null,
    turnStatus: async (_gameId: string, status: string) => {
      turnCalls.push(status);
    },
  } as unknown as ApiClient;
  return {
    client,
    turnCalls,
    setView: (next: ProjectedContext) => {
      current = next;
    },
  };
}

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  pitch = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function installSpeech() {
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      get speaking() {
        return true;
      },
      getVoices: () => [],
      speak: () => undefined,
      cancel: () => undefined,
    },
  });
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: FakeUtterance,
  });
}

describe('AC-19 · App 的 TurnGate 接线', () => {
  it.each(['chat', 'wolf-vote', 'wolf-runoff'] as const)(
    'RFC-026 · 狼队 %s 已经放行，队友播报不能把操作和计时再次暂停',
    async (pending) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        installSpeech();
        const initial = view({
          phase: 'NIGHT',
          self: { seat: 1, role: 'wolf', alive: true, personaId: null },
          pending,
          publicEvents: [],
          wolfVoteOpen: pending !== 'chat',
        });
        const { client, turnCalls, setView } = fakeClient(initial, {
          totalSeconds: 20,
          remainingSeconds: 8,
        });
        render(<App gameId="g" client={client} />);
        await waitFor(() => expect(turnCalls).toEqual(['ready']));
        setView({
          ...initial,
          privateEvents: [
            {
              gameId: 'g',
              seq: 11,
              ts: 0,
              type: 'WOLF_CHAT_POSTED',
              visibleTo: 'wolves',
              payload: { seat: 2, text: '再看一下 3 号。', round: 'night-chat' },
            },
          ],
        });
        await screen.findByRole('region', { name: '当前发言' });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
        expect(turnCalls).not.toContain('blocked');
        expect(screen.getByRole('timer').textContent).toContain('7 秒');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('补听 5 号只点亮 5 号，本人待接手。快进后再交接，同轮计时不重复播报', async () => {
    installSpeech();
    const user = userEvent.setup();
    const start = view({
      aliveSeats: [1, 2, 3, 4, 5],
      deadSeats: [6, 7, 8, 9],
      publicEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 1,
          type: 'DAY_STARTED',
          visibleTo: 'public',
          payload: { day: 2, diedLastNight: [], speechStartSeat: 5 },
        } as never,
      ],
      sheriffSeat: 5,
      badge: 'held',
      pending: null,
    });
    const { client, setView, turnCalls } = fakeClient(start, {
      totalSeconds: 120,
      remainingSeconds: 44,
    });
    const { container } = render(<App gameId="g" client={client} />);
    await user.click(await screen.findByRole('button', { name: '知道了' }));
    const active = () =>
      Array.from(container.querySelectorAll('.seat-card--speaking'), (s) =>
        s.getAttribute('data-seat'),
      );
    const info = () => container.querySelector('.status')?.textContent;
    const announcement = container.querySelector('.sr-only[role="status"]');
    if (!announcement) throw new Error('缺少牌局公告');
    expect(active()).toEqual(['5']);
    setView({
      ...start,
      pending: 'speak',
      publicEvents: [
        ...start.publicEvents,
        {
          gameId: 'g',
          seq: 2,
          ts: 2,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 5, text: '我先听 1 号的看法。' },
        } as never,
      ],
    });
    await screen.findByRole('region', { name: '当前发言' });
    await waitFor(() => expect(turnCalls.at(-1)).toBe('blocked'));
    expect(active()).toEqual(['5']);
    expect(container.querySelector('[data-seat="5"]')?.getAttribute('aria-label')).toMatch(
      /播报中.*警长/,
    );
    expect(container.querySelector('[data-seat="1"]')?.textContent).toContain('待接手');
    expect(info()).toMatch(/5 号播报中.*你待接手/);
    expect(announcement.textContent).toMatch(/你是 1 号.*5 号播报中.*你.*发言/);
    expect(announcement.textContent).not.toContain('轮到 1 号');
    await user.click(screen.getByRole('button', { name: /菜单（ESC）/ }));
    await user.click(screen.getByRole('tab', { name: '席位' }));
    expect(screen.getByRole('button', { name: /5 号：播报中.*警长/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /1 号：待接手/ })).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '下一条' }));
    await waitFor(() => expect(turnCalls.at(-1)).toBe('ready'));
    expect(active()).toEqual(['1']);
    expect(info()).toContain('1 号发言');
    expect(announcement.textContent).toContain('轮到 1 号发言');
    expect(announcement.textContent).not.toContain('播报中');
    expect(container.querySelector('[data-seat="5"]')?.textContent).toContain('已发言');
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(announcement, { childList: true, subtree: true, characterData: true });
    try {
      const timer = screen.getByRole('timer');
      const before = timer.textContent;
      await waitFor(() => expect(timer.textContent).not.toBe(before), { timeout: 2500 });
      expect(changes).not.toHaveBeenCalled();
    } finally {
      observer.disconnect();
    }
  });

  it('关键结果弹窗还开着时上报 blocked，关闭后上报 ready', async () => {
    const user = userEvent.setup();
    const { client, turnCalls } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    await waitFor(() => expect(turnCalls).toContain('blocked'));
    const know = screen.getByRole('button', { name: '知道了' });
    await user.click(know);

    await waitFor(() => expect(turnCalls.at(-1)).toBe('ready'));
    expect(turnCalls[0]).toBe('blocked');
  });

  it('blocked 期间每 5 秒重报心跳，关闭弹窗转 ready 后停止', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { client, turnCalls } = fakeClient(
        view({
          aliveSeats: [1, 3],
          deadSeats: [2],
          publicEvents: [
            ...view().publicEvents,
            {
              gameId: 'g',
              seq: 2,
              ts: 0,
              type: 'PLAYER_DIED',
              visibleTo: 'public',
              payload: { seat: 2, cause: 'lynch' },
            } as never,
          ],
        }),
      );
      render(<App gameId="g" client={client} />);

      await screen.findByRole('heading', { name: '你的身份' });
      await waitFor(() => expect(turnCalls).toContain('blocked'));
      const before = turnCalls.filter((status) => status === 'blocked').length;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(turnCalls.filter((status) => status === 'blocked').length).toBeGreaterThan(before);
      expect(turnCalls.at(-1)).toBe('blocked');

      fireEvent.click(screen.getByRole('button', { name: '知道了' }));
      await waitFor(() => expect(turnCalls.at(-1)).toBe('ready'));
      const afterReady = turnCalls.length;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(turnCalls.length).toBe(afterReady);
      expect(turnCalls.at(-1)).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  it('语音舞台播放时上报 blocked，播完（队列清空）再上报 ready', async () => {
    installSpeech();
    const user = userEvent.setup();
    const { client, turnCalls, setView } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    await user.click(screen.getByRole('button', { name: '知道了' }));
    await waitFor(() => expect(turnCalls.at(-1)).toBe('ready'));

    setView(
      view({
        publicEvents: [
          ...view().publicEvents,
          {
            gameId: 'g',
            seq: 2,
            ts: 0,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '我觉得 3 号像狼。' },
          } as never,
        ],
      }),
    );
    const stage = await screen.findByRole('region', { name: '当前发言' });
    await waitFor(() => expect(turnCalls.at(-1)).toBe('blocked'));

    await user.click(screen.getByRole('button', { name: '下一条' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull());
    await waitFor(() => expect(turnCalls.at(-1)).toBe('ready'));
    expect(turnCalls).toEqual(['blocked', 'ready', 'blocked', 'ready']);
    expect(stage).toBeTruthy();
  });
});
