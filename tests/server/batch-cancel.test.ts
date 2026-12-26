import { afterEach, expect, it, vi } from 'vitest';

import { createLlmAgent } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { SseOutputChannel } from '@server/channels/sse';
import { decide } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import { resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';
import type { StreamMessage } from '@shared/stream';
import type { SeatId } from '@shared/domain';

import { streamReducer, initialStreamState } from '@client/use-stream';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { DEGRADATION_REASON_LABELS } from '@shared/degradation';
import { table } from './orchestrator-decision-table';

it.each([
  'mapping',
  'parse',
  'same',
  'empty',
  'bad',
  'unknown',
  'abortWithoutSignal',
  'server',
  'rejectedThenError',
] as const)('真实请求的重试逐帧分稿，按最终依据分类 %s', async (kind) => {
  vi.stubEnv(API_KEY_ENV, 'local-fixture');
  const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
  const bus = new StreamBus();
  const frames: StreamMessage[] = [];
  let client = initialStreamState;
  const texts: string[] = [];
  bus.subscribe(deps.gameId, (m) => {
    frames.push(m);
    client = streamReducer(client, m);
    if (m.type === 'delta') texts.push(client.text);
  });
  let calls = 0;
  const before: string[] = [];
  let firstDelta: ((text: string) => void) | undefined;
  const agent = createLlmAgent({
    gameId: deps.gameId,
    mode: 'slaughter-side',
    decideFn: (config, input) =>
      decide(
        {
          ...config,
          async fetchImpl(_, init) {
            const stream = JSON.parse(String(init?.body)).stream === true;
            calls++;
            before.push(client.text);
            if (calls === 1) firstDelta = input.onDelta;
            if (calls === 2 && kind === 'mapping') firstDelta?.('迟到的废稿');
            if (kind === 'abortWithoutSignal') throw new DOMException('synthetic', 'AbortError');
            if (kind === 'unknown') throw new Error('synthetic');
            if (kind === 'server' || (kind === 'rejectedThenError' && calls > 1))
              return new Response('', { status: 503 });
            const invalid =
              calls === 1 &&
              (kind === 'mapping' || kind === 'same' || kind === 'rejectedThenError');
            const content =
              kind === 'empty'
                ? ''
                : kind === 'bad' || (calls === 1 && kind === 'parse')
                  ? '{"speech":"测试废稿",'
                  : JSON.stringify({
                      action: invalid ? 'kill' : 'speak',
                      speech: invalid || kind === 'same' ? '测试废稿' : '新的立场',
                      reason: '测试',
                    });
            const body = { choices: [{ [stream ? 'delta' : 'message']: { content } }] };
            return stream
              ? new Response('data: ' + JSON.stringify(body) + '\n\ndata: [DONE]\n\n', {
                  headers: { 'content-type': 'text/event-stream' },
                })
              : Response.json(body);
          },
        },
        input,
      ),
  });
  const { record } = await runGame({
    ...deps,
    decide: agent,
    output: new SseOutputChannel(bus, deps.gameId),
  });
  const row = decisionOutcomeReport(deps.gameId, record).at(-1);
  if (kind === 'mapping' || kind === 'same' || kind === 'parse') {
    const final = kind === 'same' ? '测试废稿' : '新的立场';
    expect(texts[0]).toBe('测试废稿');
    if (kind !== 'parse') expect(texts.at(-1)).toBe(final);
    expect(before).toEqual(['', '']);
    expect(row?.status).toBe('adopted');
    expect(client.text).toBe(final);
    const replay = bus.replay(deps.gameId, state.seq + 1);
    expect(replay?.filter((m) => m.type === 'delta').map((m) => m.text)).toEqual(
      kind === 'parse' ? [] : [final],
    );
    expect(replay?.reduce((s, m) => streamReducer(s, m), initialStreamState).text).toBe(final);
    return;
  }
  const reason =
    kind === 'empty'
      ? 'empty-content'
      : kind === 'bad'
        ? 'invalid-format'
        : kind === 'unknown' || kind === 'abortWithoutSignal'
          ? 'unknown'
          : 'model-error';
  expect(row).toMatchObject({ status: 'degraded', reason });
  expect(record.events.filter((e) => e.type === 'DEGRADED')).toMatchObject([
    { payload: { reason } },
  ]);
  expect(frames.filter((m) => m.type === 'degraded')).toMatchObject([{ reason }]);
  const end = deps.registry.stateOf(record);
  const snapshot = buildReplaySnapshot(end, record.events, {
    gameId: deps.gameId,
    seed: 3,
    finishedAt: 1,
  });
  expect(snapshot.timeline.find((e) => e.degradation)?.degradation?.reasonLabel).toBe(
    DEGRADATION_REASON_LABELS[reason],
  );
});

it.each([false, true])(
  '取消未提交的发言，重选取消保留规则动作且不累计故障 %s',
  async (rejectFirst) => {
    const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    const bus = new StreamBus();
    const frames: StreamMessage[] = [];
    bus.subscribe(deps.gameId, (m) => frames.push(m));
    const { record } = await runGame({
      ...deps,
      output: new SseOutputChannel(bus, deps.gameId),
      decide: async ({ seat, engineRetry, onSpeechDelta }) => {
        onSpeechDelta?.('取消旧稿');
        return rejectFirst && !engineRetry
          ? { action: { type: 'SELF_EXPOSE', seat: seat as SeatId, ts: 1 } }
          : { action: undefined, cancelled: true };
      },
    });
    const row = record.decisionOutcomes?.at(-1);
    expect(row).toMatchObject({ status: 'cancelled', decisionSeq: state.seq });
    expect(record.events.some((e) => e.type === 'DEGRADED')).toBe(false);
    if (rejectFirst) {
      expect(row?.flags).toEqual(
        expect.arrayContaining(['engine-rejected', 'reselect', 'cancelled']),
      );
      expect(record.events.find((e) => e.seq === row?.eventSeq)).toMatchObject({
        type: 'SHERIFF_SPEECH',
        payload: { speechSource: 'system' },
      });
    } else {
      expect(record.events.at(-1)?.seq).toBe(state.seq);
      for (const messages of [frames, bus.replay(deps.gameId, state.seq + 1) ?? []]) {
        const s = messages.reduce((prev, m) => streamReducer(prev, m), initialStreamState);
        expect(s).toMatchObject({ text: '', phase: 'idle', seat: null });
        expect(
          streamReducer(s, { type: 'delta', id: state.seq + 1, seat: 2, text: '主动新稿' }).text,
        ).toBe('主动新稿');
      }
    }
  },
);

it('仅将有分类依据的狼聊失败写入获权记录，私密计数不扩大', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { deps } = await table('NIGHT_WOLF_CHAT', 2);
  const { record } = await runGame({
    ...deps,
    wolfAiReady: 'model',
    phaseTimers: DEFAULT_PHASE_TIMERS,
    decide: async () => ({ action: undefined, degraded: true, failureReason: 'invalid-format' }),
  });
  const events = record.events.filter((e) => e.type === 'DEGRADED');
  expect(events.length).toBeGreaterThan(0);
  for (const e of events)
    expect(e).toMatchObject({ visibleTo: 'wolves', payload: { reason: 'invalid-format' } });
  expect(record.decisionOutcomes?.find((e) => e.degradedSeq === events[0]?.seq)).toMatchObject({
    reason: 'invalid-format',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

it.each(['cancel', 'abort', 'success', 'empty'] as const)(
  '上警并发中间一席 %s，只有真实采纳能清零连续计数，重连不改结果',
  async (kind) => {
    const { deps, state } = await table('DAY_SHERIFF_SIGNUP');
    const bus = new StreamBus();
    const seen: StreamMessage[] = [];
    bus.subscribe(deps.gameId, (message) => seen.push(message));
    const { record } = await runGame({
      ...deps,
      output: new SseOutputChannel(bus, deps.gameId),
      decide: async ({ seat }) => {
        if (seat === 4) {
          if (kind === 'abort') throw new DOMException('已取消', 'AbortError');
          if (kind === 'cancel') return { action: undefined, cancelled: true };
          if (kind === 'empty') return { action: undefined };
        } else if (seat <= 5 || seat === 7) return { action: undefined, degraded: true };
        return { action: { type: 'SHERIFF_SIGNUP', seat: seat as SeatId, ts: 1, run: false } };
      },
    });
    const actions = record.events.filter(
      (e) =>
        e.seq > state.seq &&
        e.type === 'SHERIFF_SIGNUP' &&
        (e.payload as { seat: number }).seat === 4,
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]?.payload).toMatchObject({ run: false });
    const adopted = kind === 'success';
    const status = adopted ? 'adopted' : kind === 'empty' ? 'unknown' : 'cancelled';
    const expected = adopted ? [1, 2, 1, 1] : [1, 2, 3, 1];
    for (const frames of [seen, committedMessages(record, deps.registry.stateOf(record))]) {
      const alerts = frames.filter((m) => m.type === 'degraded');
      expect(alerts.map((m) => m.seat)).toEqual([2, 3, 5, 7]);
      expect(alerts.map((m) => m.consecutive)).toEqual(expected);
    }
    const outcomes = decisionOutcomeReport(deps.gameId, record).filter((o) => o.seat === 4);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      status,
      eventSeq: actions[0]?.seq,
      decisionSeq: state.seq,
      actionType: 'SHERIFF_SIGNUP',
      fallback: false,
    });
    if (!adopted) expect(outcomes[0]?.flags).toContain(status);
    expect(outcomes[0]?.degradedSeq).toBeUndefined();
    expect(
      record.events.some(
        (e) => e.type === 'AI_THOUGHT' && (e.payload as { seat: number }).seat === 4,
      ),
    ).toBe(false);
  },
);

it('退水中一席取消，不让另一席重复决定或给默认留警编造理由', async () => {
  vi.useFakeTimers();
  const { deps, state } = await table('DAY_SHERIFF_WITHDRAW');
  const requests: number[] = [];
  const { record } = await runGame({
    ...deps,
    decide: async ({ seat, phase }) => {
      if (phase !== 'DAY_SHERIFF_WITHDRAW')
        return { action: { type: 'SHERIFF_VOTE', seat: seat as SeatId, ts: 1, target: 'abstain' } };
      requests.push(seat);
      if (seat === 2)
        return { action: undefined, cancelled: true, thought: { reason: '不应展示' } };
      return { action: { type: 'SHERIFF_WITHDRAW', seat: seat as SeatId, ts: 1, withdraw: false } };
    },
  });
  expect(requests.sort()).toEqual([2, 3]);
  const changes = record.events.filter((e) => e.seq > state.seq);
  expect(changes.filter((e) => e.type === 'SHERIFF_WITHDRAWN').map((e) => e.payload)).toMatchObject(
    [
      { seat: 2, withdraw: false },
      { seat: 3, withdraw: false },
    ],
  );
  expect(changes.some((e) => e.type === 'DEGRADED' || e.type === 'AI_THOUGHT')).toBe(false);
  expect(
    record.decisionOutcomes
      ?.filter((row) => row.phase === state.phase)
      .map((row) => [row.seat, row.status]),
  ).toEqual([
    [2, 'cancelled'],
    [3, 'adopted'],
  ]);
});

it.each(['skipText', 'retrySkip', 'mappingSkip'] as const)(
  '竞选 %s 的终局事实只有过麦，草稿不能落进事件或终稿',
  async (kind) => {
    vi.stubEnv(API_KEY_ENV, 'local-fixture');
    const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
    let calls = 0;
    const agent = createLlmAgent({
      gameId: deps.gameId,
      mode: 'slaughter-side',
      decideFn: (config, input) =>
        decide(
          {
            ...config,
            async fetchImpl(_url, init) {
              calls++;
              const stream = JSON.parse(String(init?.body)).stream === true;
              const content =
                kind === 'retrySkip' && calls === 1
                  ? '{"speech":"测试废稿",'
                  : JSON.stringify(
                      kind === 'mappingSkip' && calls === 1
                        ? { action: 'kill', speech: '测试废稿', reason: '无效' }
                        : {
                            action: 'skip',
                            reason: '主动过麦',
                            ...(kind === 'skipText' ? { speech: '测试废稿' } : {}),
                          },
                    );
              const body = { choices: [{ [stream ? 'delta' : 'message']: { content } }] };
              return stream
                ? new Response('data: ' + JSON.stringify(body) + '\n\ndata: [DONE]\n\n', {
                    headers: { 'content-type': 'text/event-stream' },
                  })
                : Response.json(body);
            },
          },
          input,
        ),
    });
    const bus = new StreamBus();
    const frames: StreamMessage[] = [];
    bus.subscribe(deps.gameId, (m) => frames.push(m));
    const { record } = await runGame({
      ...deps,
      decide: agent,
      output: new SseOutputChannel(bus, deps.gameId),
    });
    const events = record.events.filter((e) => e.seq > state.seq);
    expect(calls).toBe(kind === 'skipText' ? 1 : 2);
    expect(events.filter((e) => e.type === 'SHERIFF_SPEECH_SKIPPED')).toHaveLength(1);
    expect(events.some((e) => e.type === 'DEGRADED' || e.type === 'SHERIFF_SPEECH')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('测试废稿');
    expect(frames.some((m) => m.type === 'done' || m.type === 'degraded')).toBe(false);
  },
);

it('引擎拒绝竞选中的非法动作后，重选有自己的发言序号和逐字过程，不另起截止', async () => {
  const { deps, state } = await table('DAY_SHERIFF_SPEECH', 1, { skipFirstSpeech: false });
  const bus = new StreamBus();
  const frames: StreamMessage[] = [];
  const deadlines: number[] = [];
  bus.subscribe(deps.gameId, (m) => frames.push(m));
  const { record } = await runGame({
    ...deps,
    output: new SseOutputChannel(bus, deps.gameId),
    decide: async ({ seat, onSpeechDelta, decisionWindow, engineRetry }) => {
      if (decisionWindow) deadlines.push(decisionWindow.deadlineAt);
      if (!engineRetry) {
        onSpeechDelta?.('草稿');
        return { action: { type: 'SELF_EXPOSE', seat: seat as SeatId, ts: 1 } };
      }
      onSpeechDelta?.('竞');
      onSpeechDelta?.('选');
      return { action: { type: 'SPEECH', seat: seat as SeatId, text: '竞选', ts: 2 } };
    },
  });
  const rejected = record.events.find((e) => e.seq > state.seq && e.type === 'REJECTED');
  const speech = record.events.find((e) => e.seq > state.seq && e.type === 'SHERIFF_SPEECH');
  expect(rejected?.seq).toBe(state.seq + 1);
  expect(speech?.seq).toBe(state.seq + 2);
  expect(deadlines).toHaveLength(2);
  expect(deadlines[1]).toBe(deadlines[0]);
  expect(frames.filter((m) => m.id === speech?.seq)).toMatchObject([
    { type: 'thinking', seat: 2 },
    { type: 'delta', text: '竞' },
    { type: 'delta', text: '选' },
    { type: 'done', text: '竞选', speechSource: 'speaker' },
  ]);
});
it('上警被拒后重选取消仍保留规则生效的事件，取消不冒称成功或故障', async () => {
  const { deps, state } = await table('DAY_SHERIFF_SIGNUP');
  const { record } = await runGame({
    ...deps,
    decide: async ({ seat, engineRetry }) => {
      if (seat === 2)
        return engineRetry
          ? { action: undefined, cancelled: true }
          : { action: { type: 'SELF_EXPOSE', seat: 2, ts: 1 } };
      return { action: { type: 'SHERIFF_SIGNUP', seat: seat as SeatId, ts: 1, run: false } };
    },
  });
  const row = record.decisionOutcomes?.find((o) => o.seat === 2);
  expect(row).toMatchObject({
    status: 'cancelled',
    decisionSeq: state.seq,
    actionType: 'SHERIFF_SIGNUP',
  });
  expect(row?.flags).toEqual(expect.arrayContaining(['engine-rejected', 'reselect', 'cancelled']));
  expect(record.events.find((e) => e.seq === row?.eventSeq)).toMatchObject({
    type: 'SHERIFF_SIGNUP',
    payload: { seat: 2, run: false },
  });
  expect(record.events.some((e) => e.type === 'DEGRADED')).toBe(false);
});
