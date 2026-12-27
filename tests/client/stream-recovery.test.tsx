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

describe('C-475 · 快照恢复期间的连续三次告警（四时点、重复连接、成功重计、迟到旧连接与换局）', () => {
  const warningText = '模型不稳定，系统已按规则补位';

  it('第三次告警发生在要求快照前：首次仅提示一次，恢复与重复连接不重播旧话', async () => {
    const harness = makeHarness({ version: 45, view: baseView('g-before-req') });
    render(<App gameId="g-before-req" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    act(() => {
      harness.connections[0]?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 250,
        warned: true,
      });
    });

    await waitFor(() => expect(harness.connections).toHaveLength(2));
    expect(screen.getAllByText(warningText)).toHaveLength(1);

    act(() => {
      harness.connections[1]?.open();
      // 恢复连接补发同一触发告警与同序号重放，均不得重复提示。
      harness.connections[1]?.push({
        type: 'degraded',
        id: 45,
        seat: 3,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 3,
      });
      harness.connections[1]?.push({
        type: 'degraded',
        id: 45,
        seat: 3,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 3,
      });
      harness.connections[1]?.push({ type: 'delta', id: 251, seat: 4, text: '恢复后新发言' });
    });

    expect(screen.getAllByText(warningText)).toHaveLength(1);
    expect(screen.getByText('恢复后新发言')).toBeTruthy();
  });

  it('第三次告警发生在要求快照后至取快照前：即使恢复流交接序号更大仍补齐首次提醒且不重播旧话', async () => {
    const snapshotView = baseView('g-before-snap', {
      publicEvents: [
        ...baseView('g-before-snap').publicEvents,
        {
          gameId: 'g-before-snap',
          seq: 44,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 3, text: '我再看一轮。', speechSource: 'system' },
        } as never,
        {
          gameId: 'g-before-snap',
          seq: 45,
          ts: 0,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: {
            seat: 3,
            phase: 'DAY_SPEECH',
            reason: 'timeout',
            fallbackText: '我再看一轮。',
            speechSeq: 44,
          },
        } as never,
      ],
    });
    const harness = makeHarness({ version: 10, view: baseView('g-before-snap') });
    render(<App gameId="g-before-snap" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    // 要求快照时仅 2 次降级，尚未带 warned；取快照前第 3 次落盘并已进入 version=45。
    harness.setResponse({ version: 45, view: snapshotView });
    act(() => {
      harness.connections[0]?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 250,
      });
    });

    await waitFor(() => expect(harness.connections).toHaveLength(2));
    expect(screen.queryByText(warningText)).toBeNull();

    act(() => {
      // onOpen 先把 lastId 推进到 250，随后服务端按鉴权结果交接 seq=45 的首次 3 连降级。
      harness.connections[1]?.open();
      harness.connections[1]?.push({
        type: 'degraded',
        id: 45,
        seat: 3,
        phase: 'DAY_SPEECH',
        reason: 'timeout',
        fallbackText: '我再看一轮。',
        speechSeq: 44,
        consecutive: 3,
      });
    });

    expect(screen.getAllByText(warningText)).toHaveLength(1);
    expect(screen.getAllByText('我再看一轮。')).toHaveLength(1);

    act(() => {
      harness.connections[1]?.push({ type: 'delta', id: 251, seat: 4, text: '后续正常发言' });
    });
    expect(screen.getByText('后续正常发言')).toBeTruthy();
    expect(screen.getAllByText(warningText)).toHaveLength(1);
  });

  it('第三次告警发生在取快照后至重连间与重连后：均按序补齐首次提醒且成功重计不误报', async () => {
    const harness = makeHarness({ version: 40, view: baseView('g-between') });
    const { rerender } = render(<App gameId="g-between" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    // 场景 A：取快照后（version=40）至重连间出现第 3 次（id=42 < resumeAfter=250）。
    act(() => {
      harness.connections[0]?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 250,
      });
    });
    await waitFor(() => expect(harness.connections).toHaveLength(2));
    act(() => {
      harness.connections[1]?.open();
      harness.connections[1]?.push({
        type: 'degraded',
        id: 42,
        seat: 3,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 3,
      });
    });
    expect(screen.getAllByText(warningText)).toHaveLength(1);

    // 换局到 g-after：旧局告警清空；重连后先经过成功重计，真正连续第 3 次才提示。
    harness.setResponse({ version: 10, view: baseView('g-after') });
    rerender(<App gameId="g-after" client={harness.client} />);
    await waitFor(() =>
      expect(harness.connections.some((entry) => entry.gameId === 'g-after')).toBe(true),
    );
    expect(screen.queryByText(warningText)).toBeNull();

    // 迟到旧连接（g-between）推送告警帧不得污染新局 g-after。
    act(() => {
      harness.connections[1]?.push({
        type: 'degraded',
        id: 260,
        seat: 3,
        phase: 'DAY_SPEECH',
        consecutive: 3,
      });
    });
    expect(screen.queryByText(warningText)).toBeNull();

    const gAfterFirst = harness.connections.find((entry) => entry.gameId === 'g-after');
    act(() => {
      gAfterFirst?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 250,
      });
    });
    await waitFor(() =>
      expect(harness.connections.filter((entry) => entry.gameId === 'g-after')).toHaveLength(2),
    );
    const gAfterRecovered = harness.connections
      .filter((entry) => entry.gameId === 'g-after')
      .at(-1);

    act(() => {
      gAfterRecovered?.open();
      gAfterRecovered?.push({
        type: 'degraded',
        id: 251,
        seat: 2,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 1,
      });
      gAfterRecovered?.push({
        type: 'degraded',
        id: 252,
        seat: 3,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 2,
      });
      // 成功重计：下一次失败从 1 开始，未连续满 3 次不得误报。
      gAfterRecovered?.push({
        type: 'done',
        id: 253,
        seat: 4,
        text: '正常恢复。',
        speechSource: 'speaker',
      });
      gAfterRecovered?.push({
        type: 'degraded',
        id: 254,
        seat: 5,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 1,
      });
      gAfterRecovered?.push({
        type: 'degraded',
        id: 255,
        seat: 6,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 2,
      });
    });
    expect(screen.queryByText(warningText)).toBeNull();

    // 重连后真正达到连续第 3 次：仅提示一次。
    act(() => {
      gAfterRecovered?.push({
        type: 'degraded',
        id: 256,
        seat: 7,
        phase: 'DAY_SHERIFF_SIGNUP',
        reason: 'timeout',
        consecutive: 3,
      });
    });
    expect(screen.getAllByText(warningText)).toHaveLength(1);
  });

  it('重复连接与迟到旧连接隔离，且第 3 次恢复快照失败后仍可由 observeVersion 补连并遵守重试上限', async () => {
    const connections: (MockConnection & { forcePush: (message: StreamMessage) => void })[] = [];
    const seen: StreamMessage[] = [];
    let snapshotResult: number | null = 10;
    let exhausted = 0;

    const controller = createStreamRecovery({
      gameId: 'g-dup',
      openStream: (gameId, onMessage, options) => {
        const entry: MockConnection & { forcePush: (message: StreamMessage) => void } = {
          gameId,
          options,
          closed: false,
          push: (message) => {
            if (!entry.closed) onMessage(message);
          },
          forcePush: (message) => {
            onMessage(message);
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
      loadSnapshot: async () => snapshotResult,
      onMessage: (message) => seen.push(message),
      onExhausted: () => {
        exhausted += 1;
      },
    });

    controller.start();
    controller.start();
    expect(connections).toHaveLength(2);
    expect(connections[0]?.closed).toBe(true);

    // 即使底层传输在关闭后仍发出迟到帧，控制器代际守卫也必须拦截。
    connections[0]?.forcePush({ type: 'degraded', id: 9, seat: 3, consecutive: 3 });
    expect(seen).toEqual([]);

    // 前 2 次快照成功但继续超窗；第 3 次快照暂时失败（null），随后 observeVersion 补连。
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      snapshotResult = 10 + attempt;
      connections.at(-1)?.push({
        type: 'error',
        id: attempt,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 200 + attempt,
      });
      await waitFor(() => expect(connections).toHaveLength(2 + attempt));
    }

    snapshotResult = null;
    connections.at(-1)?.push({
      type: 'error',
      id: 3,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 203,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(connections).toHaveLength(4);

    controller.observeVersion(30);
    expect(connections).toHaveLength(5);
    expect(connections[4]?.options).toMatchObject({
      after: 203,
      snapshotVersion: 30,
      snapshotRecovery: true,
    });

    // 第 4 次超窗：达到 MAX_RECOVERY_ATTEMPTS 上限，立即停止。
    connections[4]?.push({
      type: 'error',
      id: 4,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 204,
    });
    expect(exhausted).toBe(1);
    expect(connections).toHaveLength(5);
    controller.close();
  });

  it('C-481 · 超窗快照恢复后同序号新尝试从头收到否定前缀并在终稿前展示完整新句', async () => {
    const harness = makeHarness({ version: 35, view: baseView('g-c481') });
    render(<App gameId="g-c481" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    act(() => {
      harness.connections[0]?.push({ type: 'thinking', id: 36, seat: 3 });
      harness.connections[0]?.push({ type: 'delta', id: 36, seat: 3, text: '被作废的旧稿' });
      harness.connections[0]?.push({
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 36,
      });
    });

    await waitFor(() => expect(harness.connections).toHaveLength(2));
    expect(harness.connections[0]?.closed).toBe(true);
    expect(harness.connections[1]?.options).toMatchObject({
      after: 36,
      snapshotVersion: 35,
      snapshotRecovery: true,
    });

    act(() => {
      harness.connections[1]?.open();
      harness.connections[1]?.push({ type: 'thinking', id: 36, seat: 3 });
      harness.connections[1]?.push({ type: 'delta', id: 36, seat: 3, text: '不是' });
      harness.connections[1]?.push({ type: 'delta', id: 36, seat: 3, text: '我投的。' });
    });

    expect(screen.getByText('不是我投的。')).toBeTruthy();
    expect(screen.queryByText('被作废的旧稿')).toBeNull();
    expect(screen.queryByText(/实时连接出现波动/)).toBeNull();
    expect(harness.connections).toHaveLength(2);
  });

  it('CR-032 · 断点 37 仅留「我」后超窗：快照恢复展示已保存原话「我不同意」并续播 38，无循环刷新', async () => {
    const harness = makeHarness({ version: 36, view: baseView('g-cr032') });
    render(<App gameId="g-cr032" client={harness.client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    act(() => {
      harness.connections[0]?.push({ type: 'thinking', id: 37, seat: 3 });
      harness.connections[0]?.push({ type: 'delta', id: 37, seat: 3, text: '我' });
    });
    expect(screen.getByText('我')).toBeTruthy();

    // 37 已写入快照（version=37），推送 done 前断开，38 已发 199 增量挤出 37 → 服务端要求快照。
    harness.setResponse({
      version: 37,
      view: baseView('g-cr032', {
        publicEvents: [
          ...baseView('g-cr032').publicEvents,
          {
            gameId: 'g-cr032',
            seq: 37,
            ts: 2,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 3, text: '我不同意', speechSource: 'speaker' },
          } as never,
        ],
      }),
    });

    act(() => {
      harness.connections[0]?.push({
        type: 'error',
        id: 37,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: 38,
      });
    });

    await waitFor(() => expect(harness.connections).toHaveLength(2));
    expect(harness.connections[0]?.closed).toBe(true);
    expect(harness.connections[1]?.options).toMatchObject({
      after: 38,
      snapshotVersion: 37,
      snapshotRecovery: true,
    });

    act(() => {
      harness.connections[1]?.open();
      harness.connections[1]?.push({ type: 'thinking', id: 38, seat: 4 });
      harness.connections[1]?.push({ type: 'delta', id: 38, seat: 4, text: '首' });
      harness.connections[1]?.push({ type: 'delta', id: 38, seat: 4, text: '续句' });
    });

    expect(screen.getAllByText('我不同意')).toHaveLength(1);
    expect(screen.getByText('首续句')).toBeTruthy();
    expect(screen.queryByText(/实时连接出现波动/)).toBeNull();
    expect(harness.connections).toHaveLength(2);
  });
});
