import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';

/**
 * RFC-012 §5 AC-9 / AC-13 / AC-14 / AC-15：整页集成。
 *
 * 组件单测看不到「有没有被挂上去」——删掉 `<IdCard>` 或读屏区，组件测试仍然全绿。
 */

afterEach(cleanup);

function view(partial: Partial<ProjectedContext> = {}): ProjectedContext {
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

function fakeClient(ctx: ProjectedContext) {
  const calls = { drafts: [] as string[], submitted: 0 };
  const client = {
    game: async () => ({ version: 10, view: ctx }),
    openStream: () => () => undefined,
    draft: async (_gameId: string, text: string) => {
      calls.drafts.push(text);
    },
    submit: async () => {
      calls.submitted += 1;
      return { ok: true as const };
    },
  } as unknown as ApiClient;
  return { client, calls };
}

describe('AC-15 · 身份卡与读屏区在整页里真的存在', () => {
  it('渲染「你的身份」与读屏公告', async () => {
    const { client } = fakeClient(view());
    render(<App gameId="g" client={client} />);

    expect(await screen.findByRole('heading', { name: '你的身份' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '知道了' }));
    // 公告在 effect 里写入，等它出现
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('你是 1 号'));
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('第 2 天');
    expect(status.textContent).not.toContain('时间到');
  });

  it('重投阶段显示「平票重投」而不是原始枚举', async () => {
    const { client } = fakeClient(
      view({ phase: 'DAY_VOTE_RUNOFF', pending: 'vote', legalTargets: [2] }),
    );
    render(<App gameId="g" client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: '知道了' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('平票重投'));
  });
});

describe('AC-13 · 重投只列并列者', () => {
  it('RUNOFF 时投票按钮只来自 legalTargets，且没有弃权', async () => {
    const { client } = fakeClient(
      view({ phase: 'DAY_VOTE_RUNOFF', pending: 'vote', legalTargets: [2] }),
    );
    render(<App gameId="g" client={client} />);

    const dismiss = await screen.findByRole('button', { name: '知道了' });
    expect(screen.queryByRole('button', { name: '投 2 号' })).toBeNull();
    fireEvent.click(dismiss);
    expect(screen.getByRole('button', { name: '投 2 号' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '投 3 号' })).toBeNull();
    expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
  });
});

describe('AC-11 · 草稿同步真的接上', () => {
  it('在输入框里打字会调用 client.draft', async () => {
    const user = userEvent.setup();
    const { client, calls } = fakeClient(
      view({ self: { seat: 1, role: 'seer', alive: true, personaId: null } }),
    );
    render(<App gameId="g" client={client} />);

    await user.click(await screen.findByRole('button', { name: '知道了' }));
    const box = await screen.findByLabelText('你的发言');
    await user.click(box);
    await user.paste('我怀疑 2 号。');

    await waitFor(() => expect(calls.drafts.at(-1)).toBe('我怀疑 2 号。'));
  });
});

describe('回归：SSE 不能在每次渲染时重建', () => {
  it('传入不同 client 实例重渲染，openStream 仍然只调用一次', async () => {
    const makeClient = () => {
      const state = { opens: 0, closes: 0 };
      const client = {
        game: async () => ({ version: 1, view: view() }),
        openStream: () => {
          state.opens += 1;
          return () => {
            state.closes += 1;
          };
        },
        draft: async () => undefined,
        submit: async () => ({ ok: true as const }),
        truth: async () => null,
        replay: async () => null,
      } as unknown as ApiClient;
      return { client, state };
    };

    const first = makeClient();
    const second = makeClient();
    const { rerender } = render(<App gameId="g" client={first.client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    rerender(<App gameId="g" client={second.client} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: '你的身份' })).toBeTruthy());

    // 客户端实例被换掉也不能重开流：否则浏览器会不停重连（日志刷屏）
    expect(first.state.opens).toBe(1);
    expect(second.state.opens).toBe(0);
  });
});

/** 可手动推送 SSE 消息的 App 客户端（供 C-269 的 App 级回归锁使用）。 */
function streamClient(ctx: ProjectedContext) {
  let push: ((message: StreamMessage) => void) | undefined;
  const client = {
    game: async () => ({ version: 10, view: ctx }),
    openStream: (_gameId: string, onMessage: (message: StreamMessage) => void) => {
      push = onMessage;
      return () => undefined;
    },
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
  } as unknown as ApiClient;
  return { client, push: (message: StreamMessage) => push?.(message) };
}

describe('C-269 · 单次降级在 App 就有可见标注', () => {
  it('终稿到达就显示系统代发，后续公告与草稿都不能让短句重复', async () => {
    const { client, push } = streamClient(view());
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    act(() => {
      push({ type: 'delta', id: 36, seat: 3, text: '未定稿' });
      push({ type: 'done', id: 36, seat: 3, text: '我先过。', speechSource: 'system' });
    });
    const check = () => {
      const row = screen.getByText('我先过。').closest('li');
      expect(row?.textContent).toContain('系统代发');
      expect(screen.queryByText('未定稿')).toBeNull();
    };
    check();
    act(() => {
      push({ type: 'degraded', id: 39, seat: 3, fallbackText: '我先过。', speechSeq: 36 });
    });
    check();
  });

  it('单次 degraded SSE 的 fallbackText 带「模型降级」标注，不等第 3 次 warned', async () => {
    const ctx = view({
      publicEvents: [
        ...view().publicEvents,
        {
          gameId: 'g',
          seq: 36,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 3, text: '我先过。' },
        } as never,
      ],
    });
    const { client, push } = streamClient(ctx);
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.queryByText(/模型降级/)).toBeNull();
    act(() => {
      push({
        type: 'degraded',
        id: 37,
        seat: 3,
        reason: 'timeout',
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        consecutive: 1,
      });
    });

    expect(screen.getByText(/模型降级/)).toBeTruthy();
    expect(screen.queryByText(/模型不稳定/)).toBeNull();
  });

  it('首个上警超时直接说明实际默认动作，重放和后续恢复不重复警告', async () => {
    const { client, push } = streamClient(view());
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const header = screen.getByRole('banner', { name: '对局状态' });
    const fault = {
      type: 'degraded',
      seat: 2,
      reason: 'timeout',
      phase: 'DAY_SHERIFF_SIGNUP',
    } as const;
    for (const [id, consecutive] of [
      [37, 1],
      [38, 2],
      [39, 3],
      [39, 3],
      [42, 1],
    ] as const) {
      act(() => push({ ...fault, id, consecutive }));
      expect(header.querySelector('summary')?.textContent).toMatch(/2 号.*超时.*不上警/);
      expect(header.textContent).not.toMatch(/短句|代发|投票/);
      expect(header.querySelectorAll('[role="status"]')).toHaveLength(id >= 39 ? 1 : 0);
    }
    expect(header.textContent?.match(/模型不稳定，系统已按规则补位/g)).toHaveLength(1);
    expect(header.querySelectorAll('li')).toHaveLength(1);
    expect(header.querySelector('button[aria-label="菜单（ESC）"]')).toBeTruthy();
  });

  it('仅靠投影刷新也能查回第 1 天的代发遗言，未知原因脱敏，详情可用键盘收起', async () => {
    const common = { gameId: 'g', ts: 1, visibleTo: 'public' } as const;
    const ctx = view({
      publicEvents: [
        {
          ...common,
          seq: 1,
          type: 'DAY_STARTED',
          payload: { day: 1, diedLastNight: [], speechStartSeat: 1 },
        },
        {
          ...common,
          seq: 2,
          type: 'LAST_WORDS',
          payload: { seat: 3, text: '再看一轮。', speechSource: 'system' },
        },
        { ...common, seq: 3, type: 'NIGHT_STARTED', payload: { day: 2 } },
        {
          ...common,
          seq: 4,
          type: 'DEGRADED',
          payload: {
            seat: 3,
            phase: 'DAY_LAST_WORDS',
            reason: 'RAW_STACK',
            speechSeq: 2,
            fallbackText: '再看一轮。',
          },
        },
      ] as ProjectedContext['publicEvents'],
    });
    const { client } = streamClient(ctx);
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const header = screen.getByRole('banner', { name: '对局状态' });
    const summary = header.querySelector('summary');
    if (!summary) throw new Error('缺少补位说明');
    expect(summary.textContent).toMatch(/3 号.*系统代发/);
    const user = userEvent.setup();
    const intro = screen.queryByRole('button', { name: '知道了' });
    if (intro) await user.click(intro);
    await user.click(summary);
    expect(header.querySelector('details')?.open).toBe(true);
    expect(header.querySelector('li')?.textContent).toMatch(/第 1 天.*遗言.*原因未知.*再看一轮/);
    expect(document.body.textContent).not.toContain('RAW_STACK');
    await user.keyboard('{Escape}');
    expect(header.querySelector('details')?.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull();
  });
  it('前三次连续降级仅在第三次出现全局补位说明', async () => {
    const { client, push } = streamClient(view());
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    for (const consecutive of [1, 2, 3]) {
      act(() => {
        push({
          type: 'degraded',
          id: 36 + consecutive,
          seat: 3,
          reason: 'timeout',
          phase: 'DAY_SPEECH',
          fallbackText: '我先过。',
          consecutive,
        });
      });
      const notice = screen.queryByText(/模型不稳定，系统已按规则补位/);
      if (consecutive < 3) expect(notice).toBeNull();
      else expect(notice?.getAttribute('role')).toBe('status');
    }
  });

  it('刷新后视图里的 committed DEGRADED 仍给对应发言标「模型降级」', async () => {
    const ctx = view({
      publicEvents: [
        ...view().publicEvents,
        {
          gameId: 'g',
          seq: 36,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 3, text: '我先过。' },
        } as never,
        {
          gameId: 'g',
          seq: 37,
          ts: 0,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: {
            seat: 3,
            reason: 'timeout',
            phase: 'DAY_SPEECH',
            fallbackText: '我先过。',
          },
        } as never,
      ],
    });
    const { client } = streamClient(ctx);
    render(<App gameId="g" client={client} />);

    await screen.findByRole('heading', { name: '你的身份' });
    expect(screen.getByText(/模型降级/)).toBeTruthy();
  });
});

describe('RFC-021 · App 使用服务端权威倒计时', () => {
  it('服务端 totalSeconds=120 / remainingSeconds=90 时显示 90，而不是本地 60', async () => {
    const client = {
      game: async () => ({
        version: 10,
        view: view(),
        timer: { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 90 },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    const timer = await screen.findByRole('timer');
    expect(timer.textContent).toContain('90');
    expect(timer.textContent).not.toContain('60');
  });
});

describe('RFC-026 · 发言转放逐的同一帧不能抢先交票', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function arriveAtVote(runoff: boolean, withResult = false) {
    const utterances: SpeechSynthesisUtterance[] = [];
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
    vi.stubGlobal('speechSynthesis', {
      speaking: true,
      getVoices: () => [],
      speak: (utterance: SpeechSynthesisUtterance) => utterances.push(utterance),
      cancel: vi.fn(),
    });
    let current = view({ pending: null, publicEvents: [] });
    const turns: string[] = [];
    const submit = vi.fn(async () => ({ ok: true }));
    const client = {
      game: async () => ({ version: current.publicEvents.length, view: current }),
      turnStatus: async (_id: string, status: string) => turns.push(status),
      openStream: () => () => undefined,
      submit,
    } as unknown as ApiClient;
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    const base = { gameId: 'g', ts: 0, visibleTo: 'public' as const };
    current = view({
      phase: runoff ? 'DAY_VOTE_RUNOFF' : 'DAY_VOTE',
      pending: 'vote',
      legalTargets: runoff ? [2, 3] : [2, 3, 'abstain'],
      publicEvents: [
        ...(withResult ? view().publicEvents : []),
        { ...base, seq: 2, type: 'SPEECH', payload: { seat: 2, text: '先听我说。' } },
        { ...base, seq: 3, type: 'SPEECH', payload: { seat: 3, text: '还有我。' } },
      ],
    });
    await waitFor(() => expect(utterances).toHaveLength(1));
    return { turns, submit, utterances };
  }

  function expectBlocked(turns: string[]) {
    expect(turns).toContain('blocked');
    expect(turns).not.toContain('ready');
    expect(screen.queryAllByRole('button', { name: /^投 \d+ 号$/ })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: /选择投票目标|确认投给|^弃权$/ })).toHaveLength(
      0,
    );
  }

  it.each([false, true])('先收到候选和两句发言，换句也不放行，重投=%s', async (runoff) => {
    const { turns, submit, utterances } = await arriveAtVote(runoff);
    expectBlocked(turns);
    await act(() => utterances[0]?.onend?.(new Event('end') as SpeechSynthesisEvent));
    await waitFor(() => expect(utterances).toHaveLength(2));
    expectBlocked(turns);
    await act(() => utterances[1]?.onend?.(new Event('end') as SpeechSynthesisEvent));
    expect(await screen.findByRole('button', { name: '投 2 号' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '弃权' }) !== null).toBe(!runoff);
    expect(turns.filter((entry) => entry === 'ready')).toHaveLength(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(['快进本轮', '静音', '语音出错'])('%s 后直接选票，不代投', async (action) => {
    const { turns, submit, utterances } = await arriveAtVote(false);
    expectBlocked(turns);
    if (action === '语音出错') {
      await act(() => utterances[0]?.onerror?.(new Event('error') as SpeechSynthesisErrorEvent));
    } else {
      fireEvent.click(screen.getByRole('button', { name: action }));
    }
    expect(await screen.findByRole('button', { name: '弃权' })).toBeTruthy();
    expect(turns.at(-1)).toBe('ready');
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([true, false])('结果与语音都结束才放行，先关弹窗=%s', async (closeFirst) => {
    const { turns, submit, utterances } = await arriveAtVote(false, true);
    const dismiss = () => fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    if (closeFirst) {
      dismiss();
      expectBlocked(turns);
    }
    await act(() => utterances[0]?.onend?.(new Event('end') as SpeechSynthesisEvent));
    await waitFor(() => expect(utterances).toHaveLength(2));
    await act(() => utterances[1]?.onend?.(new Event('end') as SpeechSynthesisEvent));
    if (!closeFirst) {
      expectBlocked(turns);
      dismiss();
    }
    expect(await screen.findByRole('button', { name: '投 3 号' })).toBeTruthy();
    expect(turns.at(-1)).toBe('ready');
    expect(submit).not.toHaveBeenCalled();
  });
});
