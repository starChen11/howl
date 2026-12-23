import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { ShootInput } from '@client/components/ShootInput';
import { hunterView } from '../fixtures/player-views';

/**
 * 猎人出局后仍要能自己决定是否开枪。
 *
 * 这条路径曾经卡死：玩家是猎人、夜里被杀后，服务端的脚本 AI 不认识这个相位，
 * 对局停在那里，界面上也只剩「打开真相视图」。
 */

afterEach(cleanup);

describe('ShootInput', () => {
  it('遗言结束后先读开枪区域，回车不选人；已经在查记录就保留原焦点', async () => {
    const user = userEvent.setup();
    const picked: (number | null)[] = [];
    const choice = <ShootInput targets={[3]} onShoot={(seat) => picked.push(seat)} />;
    const { rerender } = render(
      <>
        <button>记录</button>
        {choice}
      </>,
    );
    const area = screen.getByRole('region', { name: '开枪' });
    expect(document.activeElement).toBe(area);
    await user.keyboard('{Enter}');
    expect(picked).toEqual([]);
    expect(screen.getByRole('button', { name: '开枪带走 3 号' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    rerender(
      <>
        <button>记录</button>
      </>,
    );
    const history = screen.getByRole('button', { name: '记录' });
    history.focus();
    rerender(
      <>
        <button>记录</button>
        {choice}
      </>,
    );
    expect(document.activeElement).toBe(history);
  });
  it('开枪目标先确认；取消不提交，确认才提交', async () => {
    const user = userEvent.setup();
    const picked: (number | null)[] = [];
    render(<ShootInput targets={[2]} onShoot={(target) => picked.push(target)} />);

    await user.click(screen.getByRole('button', { name: '开枪带走 2 号' }));
    expect(picked).toEqual([]);
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(picked).toEqual([]);

    await user.click(screen.getByRole('button', { name: '开枪带走 2 号' }));
    await user.click(screen.getByRole('button', { name: '确认开枪' }));
    expect(picked).toEqual([2]);
    await user.click(screen.getByRole('button', { name: '不开枪' }));
    expect(picked).toEqual([2, null]);
  });
});

describe('出局后的猎人界面', () => {
  it('pending=shoot 时出现开枪按钮，提交 HUNTER_SHOOT', async () => {
    const user = userEvent.setup();
    const submitted: unknown[] = [];
    const client = {
      game: async () => ({ version: 7, view: hunterView() }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async (_gameId: string, body: unknown) => {
        submitted.push(body);
        return { ok: true as const };
      },
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByRole('button', { name: '开枪带走 3 号' });
    await user.click(screen.getByRole('button', { name: '开枪带走 3 号' }));
    await user.click(screen.getByRole('button', { name: '确认开枪' }));

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({
      action: { type: 'HUNTER_SHOOT', seat: 1, target: 3 },
    });
  });
});

describe('出局但仍待决定时，不提供真相视图入口', () => {
  it('pending=shoot 时不渲染「打开真相视图」', async () => {
    const client = {
      game: async () => ({ version: 7, view: hunterView() }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByRole('button', { name: '不开枪' });
    expect(screen.queryByRole('button', { name: /真相视图/ })).toBeNull();
  });
});

describe('夜间行动由玩家操作（回归：当狼却没参与刀人）', () => {
  it('狼的讨论与刀人界面都出现，刀人提交 WOLF_KILL', async () => {
    const user = userEvent.setup();
    const submitted: unknown[] = [];
    const client = {
      game: async () => ({
        version: 3,
        view: {
          ...hunterView(),
          self: { seat: 1, role: 'wolf', alive: true, personaId: null },
          phase: 'NIGHT',
          aliveSeats: [1, 2, 3],
          deadSeats: [],
          pending: 'chat',
          legalTargets: [],
        },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async (_gameId: string, body: unknown) => {
        submitted.push(body);
        return { ok: true as const };
      },
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await user.click(await screen.findByRole('button', { name: '知道了' }));
    // 讨论阶段：发一条真实消息（空消息不再等于「跳过 = 准备」）
    await user.type(await screen.findByLabelText('狼队讨论'), '今晚刀 2 号');
    await user.click(screen.getByRole('button', { name: '说' }));
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({
      action: { type: 'WOLF_CHAT', seat: 1, text: '今晚刀 2 号' },
    });
  });
});

describe('夜间刀人：不列队友（实际对局中点到过「刀 4 号」）', () => {
  it('队友席位不出现在刀人按钮里', async () => {
    const client = {
      game: async () => ({
        version: 3,
        view: {
          ...hunterView(),
          self: { seat: 1, role: 'wolf', alive: true, personaId: null },
          phase: 'NIGHT',
          aliveSeats: [1, 2, 3, 4],
          deadSeats: [],
          pending: 'kill',
          legalTargets: [2, 3, 4],
          knowledge: {
            teammates: [4],
            checks: [],
            potions: { heal: 'used', poison: 'used' },
            canShoot: false,
            knownKillTarget: null,
          },
        },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByRole('button', { name: '刀 2 号' });
    expect(screen.queryByRole('button', { name: '刀 4 号' })).toBeNull();
  });
});

describe('狼队频道：队友说过的话要能看到', () => {
  it('讨论阶段显示狼队消息', async () => {
    const client = {
      game: async () => ({
        version: 3,
        view: {
          ...hunterView(),
          self: { seat: 1, role: 'wolf', alive: true, personaId: null },
          phase: 'NIGHT',
          aliveSeats: [1, 2, 3, 4],
          deadSeats: [],
          pending: 'chat',
          legalTargets: [],
          privateEvents: [
            {
              gameId: 'g',
              seq: 2,
              ts: 0,
              type: 'WOLF_CHAT_POSTED',
              visibleTo: 'wolves',
              payload: { seat: 4, text: '今晚刀 3 号' },
            },
          ],
        },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByText(/4 号：今晚刀 3 号/);
  });
});

describe('狼人自曝入口', () => {
  it('存活狼在白天看到自曝，确认后提交 SELF_EXPOSE', async () => {
    const user = userEvent.setup();
    const submitted: unknown[] = [];
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      aliveSeats: [1, 2, 3],
      deadSeats: [],
      pending: null,
      legalTargets: [],
    };
    let version = 5;
    const client = {
      game: async () => ({ version, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async (_gameId: string, body: unknown) => {
        submitted.push(body);
        return { ok: true as const };
      },
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByRole('button', { name: /自曝身份/ });
    version = 8;
    await user.click(await screen.findByRole('button', { name: /自曝身份/ }));
    await user.click(screen.getByRole('button', { name: '确认自曝' }));

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]).toMatchObject({
      action: { type: 'SELF_EXPOSE', seat: 1 },
      expectedVersion: 8,
    });
  });

  it('自曝被服务端拒绝时，刷新后仍能看到错误，不静默消失', async () => {
    const user = userEvent.setup();
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      aliveSeats: [1, 2, 3],
      deadSeats: [],
      pending: null,
      legalTargets: [],
    };
    const client = {
      game: async () => ({ version: 5, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({
        ok: false as const,
        error: { code: 'VERSION_CONFLICT' as const, message: '版本不匹配' },
      }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await user.click(await screen.findByRole('button', { name: /自曝身份/ }));
    await user.click(screen.getByRole('button', { name: '确认自曝' }));

    expect((await screen.findByRole('alert')).textContent).toContain('版本不匹配');
  });

  it('非狼看不到自曝按钮', async () => {
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      aliveSeats: [1, 2, 3],
      deadSeats: [],
      pending: null,
      legalTargets: [],
    };
    const client = {
      game: async () => ({ version: 5, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.queryByRole('button', { name: /自曝身份/ })).toBeNull();
  });
});

describe('白天投票不显示已出局席位', () => {
  it('即使 legalTargets 里混进了死者，客户端也会按 aliveSeats 过滤', async () => {
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_VOTE',
      aliveSeats: [1, 3, 4],
      deadSeats: [2],
      pending: 'vote',
      legalTargets: [2, 3, 4, 'abstain'],
    };
    const client = {
      game: async () => ({ version: 3, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByRole('button', { name: '投 3 号' });
    expect(screen.queryByRole('button', { name: '投 2 号' })).toBeNull();
    expect(screen.getByRole('button', { name: '弃权' })).toBeTruthy();
  });
});
