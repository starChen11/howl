import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { latestKeyResult } from '@client/key-result';
import type { ProjectedContext } from '@shared/project';

const DAY_STARTED = {
  gameId: 'g',
  seq: 10,
  ts: 0,
  type: 'DAY_STARTED',
  visibleTo: 'public',
  payload: { day: 2, diedLastNight: [2], speechStartSeat: 3 },
} as never;

const BANISHED = {
  gameId: 'g',
  seq: 20,
  ts: 0,
  type: 'PLAYER_DIED',
  visibleTo: 'public',
  payload: { seat: 4, cause: 'lynch' },
} as never;

const GAME_OVER = {
  gameId: 'g',
  seq: 30,
  ts: 0,
  type: 'GAME_ENDED',
  visibleTo: 'public',
  payload: { result: 'good', condition: 'all-wolves-dead' },
} as never;

function view(events: ProjectedContext['publicEvents']): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [1, 3, 4],
    deadSeats: [2],
    publicEvents: events,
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
  } as ProjectedContext;
}

function clientFor(ctx: ProjectedContext): ApiClient {
  return {
    game: async () => ({ version: 3, view: ctx }),
    openStream: () => () => undefined,
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
    replay: async () => null,
  } as unknown as ApiClient;
}

afterEach(cleanup);

describe('关键结果弹窗', () => {
  it('天亮公布死者时弹出「天亮了」', async () => {
    render(<App gameId="g" client={clientFor(view([DAY_STARTED]))} />);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('天亮了')).toBeTruthy();
    expect(screen.getByText('昨晚 2 号出局。')).toBeTruthy();

    await userEvent.setup().click(screen.getByRole('button', { name: '知道了' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    ['天亮', DAY_STARTED],
    ['放逐', BANISHED],
    [
      '开枪',
      {
        gameId: 'g',
        seq: 11,
        ts: 0,
        type: 'HUNTER_SHOOT',
        visibleTo: 'public',
        payload: { seat: 2, target: 3 },
      } as never,
    ],
    [
      '自曝',
      {
        gameId: 'g',
        seq: 12,
        ts: 0,
        type: 'SELF_EXPOSE',
        visibleTo: 'public',
        payload: { seat: 2 },
      } as never,
    ],
  ] as const)('%s 时只允许在最上层操作，关闭后回到可用入口', async (_name, entry) => {
    const user = userEvent.setup();
    const { container } = render(<App gameId="g" client={clientFor(view([entry]))} />);
    const dialog = await screen.findByRole('alertdialog');
    const close = screen.getByRole('button', { name: '知道了' });
    expect(document.activeElement).toBe(close);
    for (const shift of [true, true, false, false]) {
      await user.tab({ shift });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    const menu = container.querySelector<HTMLButtonElement>('.app__menu-btn');
    if (!menu) throw new Error('菜单入口缺失');
    expect(menu.closest('[inert]')).not.toBeNull();
    menu.focus();
    expect(document.activeElement).toBe(close);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(menu.closest('[inert]')).toBeNull();
    const target = entry === DAY_STARTED ? menu : screen.getByRole('textbox', { name: '你的发言' });
    expect(document.activeElement).toBe(target);
  });

  it.each(['游戏菜单', '真相视图'])(
    '浏览器没有自动聚焦点击的按钮时，%s 仍记住入口',
    async (name) => {
      const ctx = view([]);
      const spectator: ProjectedContext = {
        ...ctx,
        self: { ...ctx.self, alive: false },
        deadSeats: [1, 2],
        aliveSeats: [3, 4],
      };
      const client = {
        ...clientFor(name === '游戏菜单' ? ctx : spectator),
        truth: async () => ({ seats: [], wolfVotes: [], deaths: [] }),
      } as unknown as ApiClient;
      render(<App gameId="g" client={client} />);
      const trigger = await screen.findByRole('button', {
        name: name === '游戏菜单' ? '菜单（ESC）' : '打开真相视图',
      });
      expect(document.activeElement).toBe(document.body);
      fireEvent.click(trigger);
      await screen.findByRole('dialog', { name });
      await userEvent.setup().keyboard('{Escape}');
      expect(document.activeElement).toBe(trigger);
    },
  );

  it.each(['游戏菜单', '真相视图'])(
    '%s 上方的结果先关，回到原按钮，再按 Escape 只关下层',
    async (name) => {
      const user = userEvent.setup();
      let ctx = view([]);
      if (name === '真相视图') {
        ctx = {
          ...ctx,
          self: { ...ctx.self, alive: false },
          aliveSeats: [3, 4],
          deadSeats: [1, 2],
        };
      }
      const client = {
        ...clientFor(ctx),
        game: async () => ({ version: 10, view: ctx }),
        truth: async () => ({ seats: [], wolfVotes: [], deaths: [] }),
      } as unknown as ApiClient;
      render(<App gameId="g" client={client} />);
      const trigger = await screen.findByRole('button', {
        name: name === '真相视图' ? '打开真相视图' : '菜单（ESC）',
      });
      await user.click(trigger);
      const under = await screen.findByRole('dialog', { name });
      const origin = under.querySelector('button');
      if (!origin) throw new Error('下层操作缺失');
      origin.focus();
      ctx = { ...ctx, publicEvents: [BANISHED] };
      const alert = await screen.findByRole('alertdialog');
      expect(alert.contains(document.activeElement)).toBe(true);
      await user.keyboard('{Escape>}');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getByRole('dialog', { name })).toBe(under);
      expect(fireEvent.keyDown(origin, { key: 'Escape', repeat: true })).toBe(false);
      expect(screen.getByRole('dialog', { name })).toBe(under);
      await user.keyboard('{/Escape}');
      expect(document.activeElement).toBe(origin);
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    },
  );

  it('私人查验结果不触发公开弹窗', async () => {
    const ctx = view([]);
    ctx.privateEvents = [
      {
        gameId: 'g',
        seq: 17,
        ts: 2,
        type: 'SEER_CHECKED',
        visibleTo: 'seer',
        payload: { seat: 1, target: 2, result: 'wolf' },
      } as never,
    ];
    render(<App gameId="g" client={clientFor(ctx)} />);
    await screen.findByRole('button', { name: '菜单（ESC）' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('放逐出局与终局都能识别', () => {
    expect(latestKeyResult([BANISHED])?.body).toBe('4 号被放逐。');
    expect(latestKeyResult([GAME_OVER])?.title).toBe('对局结束');
    expect(latestKeyResult([GAME_OVER])?.body).toContain('好人阵营胜利');
  });

  it('入夜时弹出「第 N 夜」提示', () => {
    const night = {
      gameId: 'g',
      seq: 5,
      ts: 0,
      type: 'PHASE_CHANGED',
      visibleTo: 'public',
      payload: { from: 'DAY_LYNCH', to: 'NIGHT_WOLF_CHAT' },
    } as never;
    expect(latestKeyResult([night], 2)?.title).toBe('第 2 夜');
    expect(latestKeyResult([night], 2)?.body).toContain('天黑请闭眼');
  });

  it('每一夜都能从 NIGHT_STARTED 弹出入夜提示', () => {
    const night = {
      gameId: 'g',
      seq: 5,
      ts: 0,
      type: 'NIGHT_STARTED',
      visibleTo: 'public',
      payload: {},
    } as never;
    expect(latestKeyResult([night], 3)?.title).toBe('第 3 夜');
    expect(latestKeyResult([night], 3)?.body).toContain('天黑请闭眼');
  });

  it('没有关键事件时不弹窗', () => {
    expect(latestKeyResult([])).toBeNull();
  });
});
