import { describe, expect, it } from 'vitest';

import type { InputChannel } from '@shared/channels';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';
import { initialStreamState, streamReducer } from '@client/use-stream';
import { createLlmAgent } from '@server/ai/agent';
import { Dialogue } from '@server/voice/dialogue';
import { SseOutputChannel } from '@server/channels/sse';
import { runGame } from '@server/orchestrator';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { skipSheriffElectionInRegistry } from '../helpers/sheriff';

/**
 * RFC-010 Round 12 的 5 条阻塞：把生产路径（`runGame` + `SseOutputChannel`）锁起来。
 *
 * - AC-2：`thinking` / token `delta` / `done` 的生产接线（C-272）。
 * - AC-7 / 9 / 11：模型失败 / 超时 → ≤10 字短句 + `DEGRADED.fallbackText` + `degraded` SSE（C-269）。
 * - AC-12：连续 3 次降级 → `consecutive` 到达前端 reducer 并置 `warned`。
 * - NFR-1 / C-270：30 秒硬超时是总预算（测试注入 30ms）。
 */

function skipInput(): InputChannel {
  return {
    async read() {
      return { kind: 'skip' };
    },
    close() {},
  };
}

/**
 * seed 15、玩家坐 2 号（狼）：走完首夜 → 全员不上警 → `DAY_SPEECH`。
 *
 * 白天第一个发言者是玩家（2 号）。`runGame` 第 1 步消费玩家的跳过，第 2 步才是首个
 * AI 发言，所以下面的 `maxSteps` 都从 2 起步。
 */
async function reachDaySpeech() {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  let current = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 15,
    playerSeat: 2 as never,
  });
  const stateOf = () => registry.stateOf(current);

  while (stateOf().phase === 'NIGHT_WOLF_CHAT') {
    const state = stateOf();
    const wolf = state.seats.find(
      (seat) =>
        seat.alive &&
        seat.role === 'wolf' &&
        !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    const result = await registry.submit(
      session,
      current,
      { type: 'WOLF_CHAT', ts: 1, seat: wolf, text: '' } as never,
      state.seq,
    );
    if (!result.ok) break;
    current = result.record;
  }
  for (let guard = 0; guard < 12; guard += 1) {
    const state = stateOf();
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) => seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    const result = await registry.submit(
      session,
      current,
      { type: 'WOLF_READY', ts: 1, seat: wolf } as never,
      state.seq,
    );
    if (!result.ok) break;
    current = result.record;
  }
  for (const type of ['WOLF_KILL', 'SEER_CHECK', 'WITCH_ACT'] as const) {
    const state = stateOf();
    if (state.phase === 'DAY_SPEECH') break;
    const actor =
      type === 'WOLF_KILL'
        ? state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat
        : type === 'SEER_CHECK'
          ? state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat
          : state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
    if (actor === undefined) break;
    const action =
      type === 'WITCH_ACT'
        ? { type, ts: 1, seat: actor, potion: 'none' }
        : {
            type,
            ts: 1,
            seat: actor,
            target: state.seats.find((seat) => seat.alive && seat.seat !== actor)?.seat,
          };
    const result = await registry.submit(session, current, action as never, state.seq);
    if (!result.ok) break;
    current = result.record;
  }
  current = await skipSheriffElectionInRegistry(registry, session, current);

  expect(stateOf().phase).toBe('DAY_SPEECH');
  expect(stateOf().speech?.startSeat).toBe(2);

  const bus = new StreamBus();
  const seen: StreamMessage[] = [];
  bus.subscribe(current.gameId, (message) => seen.push(message));

  return {
    registry,
    session,
    record: current,
    bus,
    seen,
    output: new SseOutputChannel(bus, current.gameId),
  };
}

describe('C-272 · 生产 token 流式：thinking → delta → done', () => {
  it('runGame 把 onSpeechDelta 与 thinking 接到真实 SSE 总线（id = SPEECH.seq）', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    const decided: number[] = [];
    const dialogue = new Dialogue();

    const result = await runGame({
      dialogue,
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      decide: async ({ seat, onSpeechDelta }) => {
        decided.push(seat);
        // 没接线时这两个回调是 undefined → 不会出现 delta。
        onSpeechDelta?.('你');
        onSpeechDelta?.('好');
        return {
          action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '你好' },
          speechJa: 'こんにちは。',
        };
      },
    });

    expect(decided).toEqual([3]);
    const speech = result.record.events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { text?: string }).text === '你好',
    );
    expect(speech).toBeDefined();
    expect(dialogue.lookup(result.record.gameId, speech?.seq ?? -1, 3, '你好')).toBe(
      'こんにちは。',
    );
    expect(JSON.stringify([result.record.events, seen])).not.toContain('こんにちは');
    // thinking 由 runGame 在调用 decide 前发出（删掉 output.thinking 这一行就红）。
    expect(seen.map((message) => message.type)).toEqual(['thinking', 'delta', 'delta', 'done']);
    for (const message of seen) expect(message.id).toBe(speech?.seq);
    expect(seen[3]).toMatchObject({ type: 'done', seat: 3, text: '你好' });
  });
});

describe('C-269 · 生产降级：短句 SPEECH + DEGRADED.fallbackText + degraded SSE', () => {
  it('模型失败 → ≤10 字短句替掉该轮，下一席位照常发言，seq 连续', async () => {
    const { registry, session, seen, output, record } = await reachDaySpeech();
    const seats: number[] = [];

    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 3,
      decide: async ({ seat }) => {
        seats.push(seat);
        if (seats.length === 1) return { action: undefined, degraded: true };
        return { action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '下一位正常。' } };
      },
    });

    expect(seats).toHaveLength(2);
    expect(seats[0]).toBe(3);
    expect(seats[1]).not.toBe(seats[0]);

    const events = result.record.events;
    const degraded = events.find((event) => event.type === 'DEGRADED');
    if (degraded === undefined) throw new Error('没有 DEGRADED 事件');
    const payload = degraded.payload as {
      seat: number;
      reason?: string;
      phase?: string;
      fallbackText?: string;
    };
    expect(payload.seat).toBe(3);
    expect(payload.reason).toBe('model-error');
    expect(payload.phase).toBe('DAY_SPEECH');
    expect(payload.fallbackText).toBeDefined();
    expect((payload.fallbackText ?? '').length).toBeLessThanOrEqual(10);

    // 短句是真正写进引擎的 SPEECH（不是 SPEECH_SKIP）。
    const shortSpeech = events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
    );
    expect(shortSpeech).toBeDefined();
    expect((shortSpeech?.payload as { text?: string }).text).toBe(payload.fallbackText);
    expect(
      events.some(
        (event) =>
          event.type === 'SPEECH_SKIPPED' && (event.payload as { seat?: number }).seat === 3,
      ),
    ).toBe(false);

    const degradedMessage = seen.find((message) => message.type === 'degraded');
    expect(degradedMessage).toMatchObject({
      type: 'degraded',
      id: degraded.seq,
      seat: 3,
      reason: 'model-error',
      phase: 'DAY_SPEECH',
      fallbackText: payload.fallbackText,
      consecutive: 1,
    });
    const doneMessage = seen.find(
      (message) => message.type === 'done' && message.id === shortSpeech?.seq,
    );
    expect(doneMessage).toMatchObject({ type: 'done', text: payload.fallbackText });

    const seqs = events.map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_value, index) => index + 1));

    const snapshot = buildReplaySnapshot(registry.stateOf(result.record), events, {
      gameId: record.gameId,
      seed: 15,
      finishedAt: 0,
    });
    expect(snapshot.degraded).toContain(degraded.seq);
    expect(
      snapshot.timeline.some((entry) => entry.text.includes(`替代发言：${payload.fallbackText}`)),
    ).toBe(true);
  });

  it('NFR-1 / C-270 · 30 秒总预算到点：不再等 120 秒阶段计时，超时同样降级', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    const startedAt = Date.now();

    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      // 生产默认 30_000；这里注入 30ms 以便真实计时（不是假的 phase timer）。
      hardTimeoutMs: 30,
      decide: () => new Promise(() => undefined),
    });
    const elapsed = Date.now() - startedAt;

    const degraded = result.record.events.find((event) => event.type === 'DEGRADED');
    if (degraded === undefined) throw new Error('没有 DEGRADED 事件');
    const payload = degraded.payload as {
      seat: number;
      reason?: string;
      fallbackText?: string;
    };
    expect(payload.reason).toBe('timeout');
    expect(payload.seat).toBe(3);
    expect((payload.fallbackText ?? '').length).toBeLessThanOrEqual(10);
    expect(
      result.record.events.some(
        (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
      ),
    ).toBe(true);
    expect(seen.find((message) => message.type === 'degraded')?.id).toBe(degraded.seq);
    // 阶段默认 120 秒：只有 30ms 总预算生效时才可能这么快。
    expect(elapsed).toBeLessThan(5_000);
  });

  it('AC-12 · 连续 3 次降级后 warned 置位，第 4 次仍调真实模型', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    let calls = 0;

    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 5,
      decide: async () => {
        calls += 1;
        return { action: undefined, degraded: true };
      },
    });

    // 第 1 步是玩家；后面 4 步都是 AI：第 4 次仍真的调用了 decide。
    expect(calls).toBe(4);
    const degraded = result.record.events.filter((event) => event.type === 'DEGRADED');
    expect(degraded).toHaveLength(4);
    const messages = seen.filter((message) => message.type === 'degraded');
    expect(messages.map((message) => message.consecutive)).toEqual([1, 2, 3, 4]);

    let state = initialStreamState;
    for (const message of seen) state = streamReducer(state, message, 1);
    expect(state.warned).toBe(true);

    // 前两次还没到阈值。
    let early = initialStreamState;
    for (const message of seen) {
      early = streamReducer(early, message, 1);
      if (message.type === 'degraded' && (message.consecutive ?? 0) === 2) break;
    }
    expect(early.warned).toBe(false);
  });
});

describe('C-273 · 决策结算后 onSpeechDelta 不得再入总线', () => {
  it('硬超时后本轮 signal 已 abort，迟到的 onSpeechDelta 不再发悬空 delta', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    let late: ((text: string) => void) | undefined;
    let passedSignal: AbortSignal | undefined;

    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      hardTimeoutMs: 30,
      decide: ({ onSpeechDelta, signal }) => {
        late = onSpeechDelta;
        passedSignal = signal;
        return new Promise(() => undefined);
      },
    });

    expect(passedSignal).toBeDefined();
    expect(passedSignal?.aborted).toBe(true);
    expect(late).toBeTypeOf('function');
    const before = seen.length;
    late?.('迟到文字');

    expect(seen).toHaveLength(before);
    expect(seen.some((message) => message.type === 'delta')).toBe(false);
    const seqs = new Set(result.record.events.map((event) => event.seq));
    for (const message of seen) expect(seqs.has(message.id)).toBe(true);
  });

  it('decider 正常返回后本轮 signal 同样结算，迟到的 onSpeechDelta 立即失效', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    let late: ((text: string) => void) | undefined;
    let passedSignal: AbortSignal | undefined;

    await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      decide: async ({ seat, onSpeechDelta, signal }) => {
        late = onSpeechDelta;
        passedSignal = signal;
        return { action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '正常发言' } };
      },
    });

    expect(passedSignal?.aborted).toBe(true);
    expect(late).toBeTypeOf('function');
    const before = seen.length;
    late?.('迟到文字');
    expect(seen).toHaveLength(before);
    expect(seen.some((message) => message.type === 'delta')).toBe(false);
  });
});

describe('C-273 · 外层 deadline 会中止 createLlmAgent 的低层调用与重试', () => {
  const CTX = {
    self: { seat: 3, role: 'seer', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 1,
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
    legalTargets: [1, 2],
    pending: 'speak',
  } as ProjectedContext;

  function withApiKey<T>(run: () => Promise<T>): Promise<T> {
    const previous = process.env['DEEPSEEK_API_KEY'];
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    return run().finally(() => {
      if (previous === undefined) delete process.env['DEEPSEEK_API_KEY'];
      else process.env['DEEPSEEK_API_KEY'] = previous;
    });
  }

  it('外层 signal 中止 → 传给低层 decide 的 signal abort，在途调用结束', async () => {
    await withApiKey(async () => {
      const outer = new AbortController();
      let lowSignal: AbortSignal | undefined;
      let calls = 0;
      let started!: () => void;
      const startedPromise = new Promise<void>((resolve) => {
        started = resolve;
      });
      const agent = createLlmAgent({
        gameId: 'g',
        seq: () => 1,
        mode: 'slaughter-side',
        decideFn: ((_deps: unknown, input: { signal?: AbortSignal }) => {
          calls += 1;
          lowSignal = input.signal;
          started();
          return new Promise((_resolve, reject) => {
            input.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('aborted', 'AbortError')),
              { once: true },
            );
          });
        }) as never,
      });
      const running = agent({
        seat: 3,
        phase: 'DAY_SPEECH',
        ctx: CTX,
        signal: outer.signal,
      });
      await startedPromise;
      outer.abort();
      const result = await Promise.race([
        running,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
      ]);

      expect(result).not.toBeNull();
      expect(lowSignal?.aborted).toBe(true);
      expect(calls).toBe(1);
      if (result !== null) expect(result.action).toBeUndefined();
    });
  });

  it('toAction 被拒时外层 signal 已中止 → 不再发起第二轮模型调用', async () => {
    await withApiKey(async () => {
      const outer = new AbortController();
      let calls = 0;
      const agent = createLlmAgent({
        gameId: 'g',
        seq: () => 1,
        mode: 'slaughter-side',
        decideFn: (async () => {
          calls += 1;
          outer.abort();
          return {
            decision: { action: 'vote', target: 2, reason: '这一相位不接受投票' },
            meta: {},
          };
        }) as never,
      });
      const result = await agent({
        seat: 3,
        phase: 'DAY_SPEECH',
        ctx: CTX,
        signal: outer.signal,
      });

      expect(calls).toBe(1);
      expect(result.action).toBeUndefined();
    });
  });

  it('runGame 的 hardTimeout 经 createLlmAgent 中止生产低层 decide（不再留 30 秒调用）', async () => {
    await withApiKey(async () => {
      const { registry, session, output } = await reachDaySpeech();
      let lowSignal: AbortSignal | undefined;
      let calls = 0;
      const agent = createLlmAgent({
        gameId: 'g',
        seq: () => 1,
        mode: 'slaughter-side',
        decideFn: ((_deps: unknown, input: { signal?: AbortSignal }) => {
          calls += 1;
          lowSignal = input.signal;
          return new Promise((_resolve, reject) => {
            input.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('aborted', 'AbortError')),
              { once: true },
            );
          });
        }) as never,
      });
      const result = await runGame({
        registry,
        session,
        input: skipInput(),
        output,
        maxSteps: 2,
        hardTimeoutMs: 30,
        decide: agent,
      });

      expect(calls).toBe(1);
      expect(lowSignal?.aborted).toBe(true);
      expect(result.record.events.some((event) => event.type === 'DEGRADED')).toBe(true);
    });
  });
});
