import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient, GameViewResponse, OpenStreamOptions } from '@client/api';
import { createStreamRecovery, MAX_RECOVERY_ATTEMPTS } from '@client/stream-recovery';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function baseView(gameId: string, partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 1,
    aliveSeats: [1, 2, 3, 4],
    deadSeats: [],
    publicEvents: [
      {
        gameId,
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 1, diedLastNight: [], speechStartSeat: 2 },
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

interface MockConnection {
  gameId: string;
  options: OpenStreamOptions | undefined;
  closed: boolean;
  push: (message: StreamMessage) => void;
  open: () => void;
}

function makeHarness(initialResponse: GameViewResponse) {
  let response = initialResponse;
  const connections: MockConnection[] = [];

  const client = {
    game: async (gameId: string) => {
      if (response.view.publicEvents[0]?.gameId !== gameId) {
        return {
          ...response,
          view: baseView(gameId),
        };
      }
      return response;
    },
    openStream: (
      gameId: string,
      onMessage: (message: StreamMessage) => void,
      options?: OpenStreamOptions,
    ) => {
      const connection: MockConnection = {
        gameId,
        options,
        closed: false,
        push: (message) => {
          if (!connection.closed) onMessage(message);
        },
        open: () => {
          if (!connection.closed) options?.onOpen?.();
        },
      };
      connections.push(connection);
      return () => {
        connection.closed = true;
      };
    },
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
    replay: async () => null,
  } as unknown as ApiClient;

  return {
    client,
    connections,
    setResponse: (next: GameViewResponse) => {
      response = next;
    },
  };
}

describe('createStreamRecovery · 超窗恢复、有限重连、过期轮询与关闭隔离', () => {
  it('收到 SNAPSHOT_REQUIRED 后立刻关闭旧流、拉快照并交接业务版本与流序号，恢复后下一句正常', async () => {
    const connections: MockConnection[] = [];
    const seen: StreamMessage[] = [];
    const synced: { version: number; streamSeq: number }[] = [];
    let snapshotCalls = 0;

    const controller = createStreamRecovery({
      gameId: 'g1',
      openStream: (gameId, onMessage, options) => {
        const entry: MockConnection = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          open: () => {
            if (!entry.closed) options?.onOpen?.();
          },
        };
        connections.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      loadSnapshot: async () => {
        snapshotCalls += 1;
        return 45;
      },
      onMessage: (message) => seen.push(message),
      onSynced: (cursor) => synced.push(cursor),
    });

    controller.start();
    expect(connections).toHaveLength(1);
    expect(connections[0]?.options?.after).toBeUndefined();

    // 模拟超窗：旧流立刻关闭，拉取快照拿到 version=45，与 resumeAfter=250 交接。
    connections[0]?.push({
      type: 'error',
      id: 1,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 250,
    });
    expect(connections[0]?.closed).toBe(true);

    await waitFor(() => expect(connections).toHaveLength(2));
    expect(snapshotCalls).toBe(1);
    expect(connections[1]?.options).toMatchObject({
      after: 250,
      snapshotVersion: 45,
      snapshotRecovery: true,
    });

    connections[1]?.open();
    expect(synced).toEqual([{ version: 45, streamSeq: 250 }]);

    connections[1]?.push({ type: 'thinking', id: 251, seat: 3 });
    connections[1]?.push({ type: 'delta', id: 251, seat: 3, text: '恢复后' });
    connections[1]?.push({
      type: 'done',
      id: 251,
      seat: 3,
      text: '恢复后正常。',
      speechSource: 'speaker',
    });
    expect(seen.map((message) => message.type)).toEqual(['error', 'thinking', 'delta', 'done']);

    controller.close();
    expect(connections[1]?.closed).toBe(true);
  });

  it('旧协议不带 resumeAfter 时仅凭权威业务版本恢复订阅', async () => {
    const connections: MockConnection[] = [];
    const controller = createStreamRecovery({
      gameId: 'g-legacy',
      openStream: (gameId, onMessage, options) => {
        const entry: MockConnection = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          open: () => {
            if (!entry.closed) options?.onOpen?.();
          },
        };
        connections.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      loadSnapshot: async () => 88,
      onMessage: () => undefined,
    });

    controller.start();
    connections[0]?.push({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED' });

    await waitFor(() => expect(connections).toHaveLength(2));
    expect(connections[1]?.options).toMatchObject({
      after: 88,
      snapshotVersion: 88,
      snapshotRecovery: true,
    });
    controller.close();
  });

  it('持续超窗时只做有限次重连（MAX_RECOVERY_ATTEMPTS），绝不无限循环请求快照', async () => {
    const connections: MockConnection[] = [];
    let snapshotCalls = 0;
    let exhausted = 0;

    const controller = createStreamRecovery({
      gameId: 'g-loop',
      openStream: (gameId, onMessage, options) => {
        const entry: MockConnection = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          open: () => {
            if (!entry.closed) options?.onOpen?.();
          },
        };
        connections.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      loadSnapshot: async () => {
        snapshotCalls += 1;
        return 100 + snapshotCalls;
      },
      onMessage: () => undefined,
      onExhausted: () => {
        exhausted += 1;
      },
    });

    controller.start();
    for (let attempt = 0; attempt < MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      const current = connections[attempt];
      expect(current).toBeDefined();
      // 真实浏览器在收到 200 SSE 头时会先触发 onopen 再收到 SNAPSHOT_REQUIRED；
      // 仅凭 onopen 不能清零连续超窗计数。
      current?.open();
      current?.push({
        type: 'error',
        id: attempt + 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 200 + attempt,
      });
      await waitFor(() => expect(connections).toHaveLength(attempt + 2));
    }

    // 第 MAX_RECOVERY_ATTEMPTS + 1 次再次超窗：立即停止，不再拉快照或重开连接。
    const last = connections[MAX_RECOVERY_ATTEMPTS];
    last?.open();
    last?.push({
      type: 'error',
      id: 99,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 300,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(last?.closed).toBe(true);
    expect(snapshotCalls).toBe(MAX_RECOVERY_ATTEMPTS);
    expect(connections).toHaveLength(MAX_RECOVERY_ATTEMPTS + 1);
    expect(exhausted).toBe(1);
    controller.close();
  });

  it('在途快照恢复期间关闭后，晚到的快照响应不得重开连接或触发回调', async () => {
    const pendingSnapshot: { resolve: ((version: number | null) => void) | null } = {
      resolve: null,
    };
    const connections: MockConnection[] = [];
    const synced: unknown[] = [];

    const controller = createStreamRecovery({
      gameId: 'g-close',
      openStream: (gameId, onMessage, options) => {
        const entry: MockConnection = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          open: () => {
            if (!entry.closed) options?.onOpen?.();
          },
        };
        connections.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      loadSnapshot: () =>
        new Promise<number | null>((resolve) => {
          pendingSnapshot.resolve = resolve;
        }),
      onMessage: () => undefined,
      onSynced: (cursor) => synced.push(cursor),
    });

    controller.start();
    connections[0]?.push({
      type: 'error',
      id: 1,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 120,
    });
    expect(pendingSnapshot.resolve).not.toBeNull();

    // 在途快照还没回来就关闭（卸载或换局）。
    controller.close();
    pendingSnapshot.resolve?.(120);
    await Promise.resolve();
    await Promise.resolve();

    expect(connections).toHaveLength(1);
    expect(synced).toEqual([]);
  });
});

describe('App / useGameSession 集成 · 过麦清稿、超窗恢复、过期轮询与换局', () => {
  it('半句草稿后直跳与重试改选跳过：投影版本推进立即清稿，保留同文归属，下一句正常', async () => {
    const initialCtx = baseView('g1', {
      publicEvents: [
        ...baseView('g1').publicEvents,
        {
          gameId: 'g1',
          seq: 10,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 3, text: '我先过。', speechSource: 'speaker' },
        } as never,
      ],
    });
    const harness = makeHarness({ version: 10, view: initialCtx });
    render(<App gameId="g1" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    // AI 3 号开始流式发言（预期 seq=11），渲染出半句草稿。
    act(() => {
      harness.connections[0]?.push({ type: 'thinking', id: 11, seat: 3 });
      harness.connections[0]?.push({ type: 'delta', id: 11, seat: 3, text: '未定稿半句' });
    });
    expect(screen.getByText('未定稿半句')).toBeTruthy();

    // 服务端落盘 REJECTED(11) + SPEECH_SKIPPED(12) + 阶段跳转至 DAY_VOTE（version=13）。
    harness.setResponse({
      version: 13,
      view: baseView('g1', {
        phase: 'DAY_VOTE',
        publicEvents: [
          ...initialCtx.publicEvents,
          {
            gameId: 'g1',
            seq: 12,
            ts: 0,
            type: 'SPEECH_SKIPPED',
            visibleTo: 'public',
            payload: { seat: 3 },
          } as never,
          {
            gameId: 'g1',
            seq: 13,
            ts: 0,
            type: 'PHASE_CHANGED',
            visibleTo: 'public',
            payload: { from: 'DAY_SPEECH', to: 'DAY_VOTE' },
          } as never,
        ],
      }),
    });

    await waitFor(() => expect(screen.queryByText('未定稿半句')).toBeNull());
    // 迟到的旧草稿 delta(11) 不得复活。
    act(() => {
      harness.connections[0]?.push({ type: 'delta', id: 11, seat: 3, text: '迟到残句' });
    });
    expect(screen.queryByText('迟到残句')).toBeNull();
    // 已有真实同文发言完好保留，不改归属。
    expect(screen.getByText('我先过。')).toBeTruthy();
  });

  it('过期轮询不回退版本也不误清更新的草稿', async () => {
    let callIndex = 0;
    const slowPoll: { resolve: ((value: GameViewResponse) => void) | null } = { resolve: null };
    const connections: MockConnection[] = [];
    const client = {
      game: () => {
        callIndex += 1;
        if (callIndex === 1) {
          return Promise.resolve({ version: 10, view: baseView('g-stale') });
        }
        if (callIndex === 2) {
          return new Promise<GameViewResponse>((resolve) => {
            slowPoll.resolve = resolve;
          });
        }
        return Promise.resolve({ version: 12, view: baseView('g-stale') });
      },
      openStream: (
        gameId: string,
        onMessage: (message: StreamMessage) => void,
        options?: OpenStreamOptions,
      ) => {
        const entry: MockConnection = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          open: () => {
            if (!entry.closed) options?.onOpen?.();
          },
        };
        connections.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g-stale" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    // 等待第 3 次快轮询把版本推进到 12。
    await waitFor(() => expect(callIndex).toBeGreaterThanOrEqual(3));

    // 新草稿 id=13 正在流式输出。
    act(() => {
      connections[0]?.push({ type: 'delta', id: 13, seat: 2, text: '最新逐字草稿' });
    });
    expect(screen.getByText('最新逐字草稿')).toBeTruthy();

    // 第 2 次慢轮询（旧版本 10）迟到返回：必须被忽略，草稿完好。
    await act(async () => {
      slowPoll.resolve?.({ version: 10, view: baseView('g-stale') });
      await Promise.resolve();
    });
    expect(screen.getByText('最新逐字草稿')).toBeTruthy();
  });

  it('超过 200 帧超窗后在页面内自动快照恢复、清除报错横幅并接收下一句，换局后旧流彻底隔离', async () => {
    const harness = makeHarness({ version: 10, view: baseView('g1') });
    const { rerender, unmount } = render(<App gameId="g1" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    // 更新服务端最新快照为 version=45，并推超窗事件。
    harness.setResponse({
      version: 45,
      view: baseView('g1', {
        publicEvents: [
          ...baseView('g1').publicEvents,
          {
            gameId: 'g1',
            seq: 45,
            ts: 0,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '快照里的上一句。', speechSource: 'speaker' },
          } as never,
        ],
      }),
    });

    act(() => {
      harness.connections[0]?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 250,
      });
    });

    await waitFor(() => expect(harness.connections).toHaveLength(2));
    expect(harness.connections[0]?.closed).toBe(true);
    expect(harness.connections[1]?.options).toMatchObject({
      after: 250,
      snapshotVersion: 45,
      snapshotRecovery: true,
    });

    act(() => {
      harness.connections[1]?.open();
      harness.connections[1]?.push({ type: 'thinking', id: 251, seat: 3 });
      harness.connections[1]?.push({ type: 'delta', id: 251, seat: 3, text: '恢复后的下一句' });
    });
    expect(screen.getByText('恢复后的下一句')).toBeTruthy();
    expect(screen.queryByText(/实时连接出现波动/)).toBeNull();

    // 换局到 g2：g1 连接关闭，g1 的晚到帧不污染 g2。
    harness.setResponse({ version: 1, view: baseView('g2') });
    rerender(<App gameId="g2" client={harness.client} />);
    await waitFor(() =>
      expect(harness.connections.some((entry) => entry.gameId === 'g2')).toBe(true),
    );
    expect(harness.connections[1]?.closed).toBe(true);
    expect(screen.queryByText('恢复后的下一句')).toBeNull();

    const g2Conn = harness.connections.find((entry) => entry.gameId === 'g2');
    act(() => {
      harness.connections[1]?.push({ type: 'delta', id: 252, seat: 4, text: '旧局晚到消息' });
      g2Conn?.push({ type: 'delta', id: 2, seat: 4, text: '新局正常首句' });
    });
    expect(screen.queryByText('旧局晚到消息')).toBeNull();
    expect(screen.getByText('新局正常首句')).toBeTruthy();

    unmount();
    expect(g2Conn?.closed).toBe(true);
  });
});
