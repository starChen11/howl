import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { Notepad, notepadKey } from '@client/components/Notepad';
import { TruthViewPanel } from '@client/components/TruthViewPanel';
import type { TruthView } from '@shared/truth';
import { spectatorView as view, spectatorClient as fakeClient } from '../fixtures/player-views';

/**
 * RFC-013 §5 AC-5 ~ AC-7 / AC-11 / AC-13 ~ AC-15：观战、真相零副作用、记事板隔离。
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('AC-12 · 活着的玩家没有真相入口', () => {
  it('进行中不渲染观战条，也没有真相按钮', async () => {
    const { client } = fakeClient(
      view({ self: { seat: 1, role: 'villager', alive: true, personaId: null } }),
    );
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.queryByText(/你已出局/)).toBeNull();
    expect(screen.queryByRole('button', { name: /真相视图/ })).toBeNull();
  });
});

describe('AC-5 ~ AC-7 · 出局后观战', () => {
  it('没有发言输入、没有投票，只有观战提示', async () => {
    const { client } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.getByText(/你已出局，正在观战/)).toBeTruthy();
    expect(screen.queryByLabelText('你的发言')).toBeNull();
    expect(screen.queryByRole('button', { name: /投 \d+ 号/ })).toBeNull();
  });
});

describe('AC-8 ~ AC-11 · 真相视图', () => {
  it('默认关闭，开启后显示所有人身份，开关不提交任何 action', async () => {
    const user = userEvent.setup();
    const { client, calls } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.queryByRole('heading', { name: '真相视图' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '打开真相视图' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '真相视图' })).toBeTruthy());
    expect(screen.getByText(/2 号：狼人/)).toBeTruthy();
    // 关闭后内容必须真的消失，而不只是标题消失（评审 C-136）
    await user.click(screen.getByRole('button', { name: '关闭真相视图' }));
    await waitFor(() => expect(screen.queryByText(/2 号：狼人/)).toBeNull());
    expect(screen.queryByRole('heading', { name: '真相视图' })).toBeNull();

    // 开关是纯视图状态：没有任何写操作，视图快照也没变（AC-11）
    expect(calls.submits).toBe(0);
    expect(calls.drafts).toBe(0);
    expect(calls.truth).toBe(1);
  });
});

describe('AC-13 ~ AC-15 · 记事板', () => {
  it('内容只写本地，刷新后仍在，且不会提交给服务端', async () => {
    const user = userEvent.setup();
    const { client, calls } = fakeClient(view());
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    await user.click(screen.getByRole('button', { name: '知道了' }));
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '记事板' }));
    const box = await screen.findByLabelText('记事板内容');
    await user.click(box);
    await user.paste('3 号发言太急，可疑。');

    expect(localStorage.getItem(notepadKey('g'))).toBe('3 号发言太急，可疑。');
    expect(calls.submits).toBe(0);

    // 重新挂载（模拟刷新）：内容仍在
    cleanup();
    render(<Notepad gameId="g" />);
    expect((screen.getByLabelText('记事板内容') as HTMLTextAreaElement).value).toBe(
      '3 号发言太急，可疑。',
    );
  });
});

describe('AC-4 · 点面板条目真的定位到发言', () => {
  it('高亮对应 data-seq 的行并调用 scrollIntoView', async () => {
    const user = userEvent.setup();
    const scrolls: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) {
      scrolls.push(this.dataset['seq'] ?? '');
    };

    try {
      const ctx = view({
        self: { seat: 1, role: 'villager', alive: false, personaId: null },
        publicEvents: [
          {
            gameId: 'g',
            seq: 1,
            ts: 0,
            type: 'DAY_STARTED',
            visibleTo: 'public',
            payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
          } as never,
          {
            gameId: 'g',
            seq: 2,
            ts: 0,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '我觉得 3 号像' },
          } as never,
        ],
      });
      const { client } = fakeClient(ctx);
      render(<App gameId="g" client={client} />);

      await screen.findByRole('heading', { name: '你的身份' });
      await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
      await user.click(screen.getByRole('tab', { name: '公开事件' }));
      await user.click(screen.getByRole('button', { name: /1 号出局/ }));

      await waitFor(() => expect(scrolls).toContain('2'));
      const line = document.querySelector('[data-seq="2"]');
      expect(line?.className).toContain('feed__line--highlight');

      // 收起后再点同一条公告，也要打开对应发言。仅保存上次序号不能触发第二次定位。
      await user.click(screen.getByRole('button', { name: '收起记录' }));
      expect(screen.getByRole('button', { name: /展开记录/ })).toBeTruthy();
      scrolls.length = 0;
      await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
      await user.click(screen.getByRole('tab', { name: '公开事件' }));
      await user.click(screen.getByRole('button', { name: /1 号出局/ }));
      await waitFor(() => expect(scrolls).toContain('2'));
      expect(screen.getByRole('button', { name: '收起记录' })).toBeTruthy();
      expect(document.querySelector('.feed__line--highlight')?.textContent).toContain(
        '我觉得 3 号像',
      );
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

describe('AC-5 / AC-7 · 观战仍能看发言与公开事件', () => {
  it('出局后发言流与事件面板都在', async () => {
    const ctx = view({
      publicEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'DAY_STARTED',
          visibleTo: 'public',
          payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
        } as never,
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 2, text: '后面这局我看完了' },
        } as never,
      ],
    });
    const { client } = fakeClient(ctx);
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.getByText('后面这局我看完了')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '公开事件' }));
    expect(screen.getByRole('heading', { name: '公开事件' })).toBeTruthy();
  });
});

describe('AC-13 / AC-14 · 记事板内容不会随发言提交', () => {
  it('写了记事板再发言，提交的文本里不含记事板内容', async () => {
    const user = userEvent.setup();
    const submitted: string[] = [];
    const ctx = view({
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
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
    });
    const drafts: string[] = [];
    const client = {
      game: async () => ({ version: 3, view: ctx }),
      openStream: () => () => undefined,
      draft: async (_gameId: string, text: string) => {
        drafts.push(text);
      },
      submit: async (_gameId: string, body: { action: { text?: string } }) => {
        submitted.push(body.action.text ?? '');
        return { ok: true as const };
      },
      truth: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    await user.click(screen.getByRole('button', { name: '知道了' }));
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '记事板' }));
    const notepad = await screen.findByLabelText('记事板内容');
    await user.click(notepad);
    await user.paste('3 号可疑（私密）');
    await user.keyboard('{Escape}');

    const box = await screen.findByLabelText('你的发言');
    await user.click(box);
    await user.paste('我只说公开的话。');
    // 提交按钮（与 Enter 等价；这里用按钮更贴近真实操作）
    await user.click(screen.getByRole('button', { name: '发言' }));

    await waitFor(() => expect(submitted).toContain('我只说公开的话。'));
    for (const text of submitted) expect(text).not.toContain('3 号可疑');
    // 草稿同样不能把记事板带出去（C-140 的真实泄漏路径）
    expect(drafts.length).toBeGreaterThan(0);
    for (const text of drafts) expect(text).not.toContain('3 号可疑');
  });
});

describe('AC-7 · 对局结束后仍能看到完整信息', () => {
  it('FINISHED 时观战条、发言流与公开事件都在', async () => {
    const ctx = view({
      phase: 'FINISHED',
      publicEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'DAY_STARTED',
          visibleTo: 'public',
          payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
        } as never,
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 2, text: '这局打完了' },
        } as never,
      ],
    });
    const { client } = fakeClient(ctx);
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.getByText('这局打完了')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '公开事件' }));
    expect(screen.getByRole('heading', { name: '公开事件' })).toBeTruthy();
    expect(screen.getByText(/你已出局，正在观战/)).toBeTruthy();
  });
});

describe('AC-9 · 真相区渲染动作与出局记录', () => {
  it('显示狼的动作与死因', async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    await user.click(screen.getByRole('button', { name: '打开真相视图' }));

    await waitFor(() => expect(screen.getByText(/袭击了 1 号/)).toBeTruthy());
    expect(screen.getByText(/第 2 夜，被狼刀/)).toBeTruthy();
    expect(screen.getByText(/第 1 夜：2→1/)).toBeTruthy();
  });
});

describe('C-171 · 对局已释放时仍能看到复盘', () => {
  it('game() 抛错后回落到 replay；点「再来一局」用快照里的 aiMode 重开', async () => {
    const snapshot = {
      gameId: 'g',
      seed: 1,
      finishedAt: 0,
      result: 'good' as const,
      winCondition: '狼人全部出局',
      aiMode: 'scripted' as const,
      timeline: [{ seq: 1, day: 1, phase: 'DAY_SPEECH', text: '身份分配完成' }],
      seats: [
        {
          seat: 1,
          role: 'villager',
          roleLabel: '村民',
          personaId: null,
          personaLabel: null,
          alive: true,
        },
      ],
      thoughts: [{ seq: 2, seat: 1, kind: 'speech' as const, reason: '释放后仍可读', chose: '' }],
      degraded: [],
    };

    const restart = vi.fn(async () => null);
    const client = {
      game: async () => {
        throw new Error('读取对局失败：410');
      },
      replay: async () => snapshot,
      restart,
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await waitFor(() => expect(screen.getByRole('heading', { name: '复盘' })).toBeTruthy());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '推理' }));
    expect(screen.getByText(/释放后仍可读/)).toBeTruthy();

    // C-289：已释放局的 view 永远是 null，重开必须读 snapshot.aiMode。
    await user.click(screen.getByRole('button', { name: '再来一局' }));
    await waitFor(() => expect(restart).toHaveBeenCalledWith('scripted'));
  });

  it('已释放局快照没有 aiMode 时点「再来一局」会显示错误而不是静默', async () => {
    const snapshot = {
      gameId: 'g',
      seed: 1,
      finishedAt: 0,
      result: 'good' as const,
      winCondition: '狼人全部出局',
      timeline: [{ seq: 1, day: 1, phase: 'DAY_SPEECH', text: '身份分配完成' }],
      seats: [],
      thoughts: [],
      degraded: [],
    };
    const restart = vi.fn(async () => null);
    const client = {
      game: async () => {
        throw new Error('读取对局失败：410');
      },
      replay: async () => snapshot,
      restart,
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: '复盘' })).toBeTruthy());

    await userEvent.setup().click(screen.getByRole('button', { name: '再来一局' }));
    expect((await screen.findByRole('alert')).textContent).toContain('缺少本局 AI 模式');
    expect(restart).not.toHaveBeenCalled();
  });
});

describe('矩阵：五种角色出局后（无待决定）都能观战与看真相', () => {
  for (const role of ['wolf', 'villager', 'seer', 'witch', 'hunter'] as const) {
    it(`${role} 出局后：没有输入框、没有投票，有观战提示与真相入口`, async () => {
      const { client } = fakeClient(
        view({
          self: { seat: 1, role, alive: false, personaId: null },
          phase: 'DAY_SPEECH',
          legalTargets: [],
          pending: null,
        }),
      );
      render(<App gameId="g" client={client} />);

      await screen.findByRole('heading', { name: '你的身份' });
      expect(screen.getByText(/你已出局，正在观战/)).toBeTruthy();
      expect(screen.queryByLabelText('你的发言')).toBeNull();
      expect(screen.queryByRole('button', { name: /投 \d+ 号/ })).toBeNull();
      expect(screen.getByRole('button', { name: '打开真相视图' })).toBeTruthy();
    });
  }
});

describe('CR-032 · 真相抽屉分开展示系统代发、存疑记录与玩家动作', () => {
  it('系统代发与存疑不署在席位动作下，独立展示原日次与补位轮次', () => {
    const truthData: TruthView = {
      seats: [
        { seat: 2, role: 'wolf', roleLabel: '狼人', alive: true, actions: ['竞选发言：我先过。'] },
        { seat: 3, role: 'villager', roleLabel: '村民', alive: false, actions: ['放弃遗言'] },
        { seat: 4, role: 'seer', roleLabel: '预言家', alive: true, actions: ['上警'] },
        { seat: 5, role: 'villager', roleLabel: '村民', alive: false, actions: [] },
        { seat: 6, role: 'villager', roleLabel: '村民', alive: false, actions: [] },
      ],
      wolfVotes: [{ day: 1, votes: [{ seat: 2, target: 3 }] }],
      deaths: [
        { seat: 3, day: 1, cause: 'wolf' },
        { seat: 5, day: 1, cause: 'lynch' },
      ],
      speechRecords: [
        {
          seq: 12,
          seat: 4,
          day: 1,
          kind: 'sheriff-speech',
          source: 'system',
          text: '我先过。',
        },
        {
          seq: 40,
          seat: 5,
          day: 1,
          kind: 'last-words',
          source: 'system',
          text: '我先过。',
        },
        {
          seq: 42,
          seat: 6,
          day: 1,
          kind: 'last-words',
          source: 'uncertain',
          text: '我先过。',
        },
      ],
      degraded: [{ seat: 5, day: 1 }],
    };

    const { container } = render(<TruthViewPanel truthData={truthData} />);
    const seatLines = Array.from(container.querySelectorAll('.truth__seat-line')).map(
      (node) => node.textContent ?? '',
    );
    expect(seatLines.some((line) => line.includes('2 号：狼人：竞选发言：我先过。'))).toBe(true);
    expect(seatLines.some((line) => line.includes('3 号：村民（已出局）：放弃遗言'))).toBe(true);
    for (const seat of [4, 5, 6]) {
      const line = seatLines.find((text) => text.startsWith(`${seat} 号：`));
      expect(line).toBeDefined();
      expect(line).not.toContain('我先过。');
      expect(line).not.toContain('遗言：');
      expect(line).not.toContain('竞选发言：');
    }

    expect(screen.getByRole('heading', { name: '系统代发与存疑记录' })).toBeTruthy();
    expect(screen.getByText('系统代发（4 号，第 1 天，竞选发言轮次）：我先过。')).toBeTruthy();
    expect(screen.getByText('系统代发（5 号，第 1 天，遗言轮次）：我先过。')).toBeTruthy();
    expect(screen.getByText('来源存疑（6 号，第 1 天，遗言轮次）：我先过。')).toBeTruthy();
    expect(
      screen.getByText('5 号（第 1 天）：本轮模型未给出可用结果，已用系统默认动作补齐'),
    ).toBeTruthy();

    // 旧快照没有 speechRecords 时不渲染该区块
    cleanup();
    const { speechRecords: _, ...legacyTruth } = truthData;
    void _;
    render(<TruthViewPanel truthData={legacyTruth} />);
    expect(screen.queryByRole('heading', { name: '系统代发与存疑记录' })).toBeNull();
  });
});
