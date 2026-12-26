import { describe, expect, it } from 'vitest';

import type { InputChannel } from '@shared/channels';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';
import { currentSpeaker } from '@engine/phases/day';
import {
  nextSheriffSpeaker,
  pendingSheriffVoters,
  pendingSignups,
  pendingWithdrawals,
  sheriffOrderOptions,
} from '@engine/phases/sheriff';
import { initialStreamState, streamReducer } from '@client/use-stream';
import { createLlmAgent } from '@server/ai/agent';
import { SseOutputChannel } from '@server/channels/sse';
import { runGame } from '@server/orchestrator';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { committedMessages } from '@server/routes/stream';
import { GameRegistry } from '@server/store/game-registry';
import type { GameRecord, SessionRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { skipLastWordsInRegistry, skipSheriffElectionInRegistry } from '../helpers/sheriff';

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

type ExtendedStreamMessage = StreamMessage & {
  speechSource?: 'speaker' | 'system' | 'uncertain';
  speechSeq?: number;
  consecutive?: number;
};

function extended(message: StreamMessage | undefined): ExtendedStreamMessage {
  if (message === undefined) throw new Error('缺少流消息');
  return message as ExtendedStreamMessage;
}

async function submitOrThrow(
  registry: GameRegistry,
  session: SessionRecord,
  record: GameRecord,
  action: Record<string, unknown>,
): Promise<GameRecord> {
  const state = registry.stateOf(record);
  const result = await registry.submit(session, record, action as never, state.seq);
  if (!result.ok) throw new Error(`提交失败：${result.code ?? 'UNKNOWN'}`);
  return result.record;
}

function observeGame(gameId: string) {
  const bus = new StreamBus();
  const seen: StreamMessage[] = [];
  bus.subscribe(gameId, (message) => seen.push(message));
  return { bus, seen, output: new SseOutputChannel(bus, gameId) };
}

async function nightToSheriffSignup(seed: number, playerSeat: number) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  let record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed,
    playerSeat: playerSeat as never,
  });
  const stateOf = () => registry.stateOf(record);

  for (let guard = 0; guard < 20; guard += 1) {
    const state = stateOf();
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) =>
        seat.alive &&
        seat.role === 'wolf' &&
        !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    record = await submitOrThrow(registry, session, record, {
      type: 'WOLF_CHAT',
      ts: 1,
      seat: wolf,
      text: '',
    });
  }
  for (let guard = 0; guard < 20; guard += 1) {
    const state = stateOf();
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) => seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    record = await submitOrThrow(registry, session, record, {
      type: 'WOLF_READY',
      ts: 1,
      seat: wolf,
    });
  }
  for (const type of ['WOLF_KILL', 'SEER_CHECK', 'WITCH_ACT'] as const) {
    const state = stateOf();
    if (state.phase === 'DAY_SHERIFF_SIGNUP') break;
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
    record = await submitOrThrow(registry, session, record, action);
  }
  expect(stateOf().phase).toBe('DAY_SHERIFF_SIGNUP');
  return { store, registry, session, record };
}

async function sheriffFixture(
  target: 'DAY_SHERIFF_SPEECH' | 'DAY_SHERIFF_PK' | 'DAY_SHERIFF_FINAL_SPEECH',
  options: { firstSpeakerText?: string } = {},
) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  let record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 3,
    playerSeat: 1 as never,
  });
  const state = () => registry.stateOf(record);
  const wolves = state().seats.filter((seat) => seat.role === 'wolf');
  for (const { seat } of wolves) {
    record = await submitOrThrow(registry, session, record, { type: 'WOLF_READY', ts: 1, seat });
  }
  for (const { seat } of wolves) {
    record = await submitOrThrow(registry, session, record, {
      type: 'WOLF_VOTE',
      ts: 1,
      seat,
      target: 'abstain',
    });
  }
  const seer = state().seats.find((seat) => seat.role === 'seer');
  const witch = state().seats.find((seat) => seat.role === 'witch');
  if (seer === undefined || witch === undefined) throw new Error('夹具缺少神职');
  record = await submitOrThrow(registry, session, record, {
    type: 'SEER_CHECK',
    ts: 1,
    seat: seer.seat,
    target: 1,
  });
  record = await submitOrThrow(registry, session, record, {
    type: 'WITCH_ACT',
    ts: 1,
    seat: witch.seat,
    potion: 'none',
  });
  expect(state().phase).toBe('DAY_SHERIFF_SIGNUP');
  for (const seat of pendingSignups(state())) {
    record = await submitOrThrow(registry, session, record, {
      type: 'SHERIFF_SIGNUP',
      ts: 1,
      seat,
      run: seat === 2 || seat === 3,
    });
  }
  expect(state().phase).toBe('DAY_SHERIFF_SPEECH');
  const { bus, seen, output } = observeGame(record.gameId);
  const runOnce = async (decide: Parameters<typeof runGame>[0]['decide']) => {
    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: skipInput(),
      output,
      maxSteps: 1,
      decide,
    });
    record = result.record;
    return result;
  };

  if (target === 'DAY_SHERIFF_SPEECH') {
    return { store, registry, session, record, bus, seen, output, runOnce };
  }

  const { firstSpeakerText } = options;
  if (firstSpeakerText !== undefined) {
    await runOnce(async ({ seat }) => ({
      action: { type: 'SPEECH', ts: 1, seat: seat as never, text: firstSpeakerText },
    }));
  }
  while (state().phase === 'DAY_SHERIFF_SPEECH') {
    const seat = nextSheriffSpeaker(state());
    if (seat === undefined) break;
    record = await submitOrThrow(registry, session, record, { type: 'SPEECH_SKIP', ts: 1, seat });
  }
  expect(state().phase).toBe('DAY_SHERIFF_WITHDRAW');
  while (state().phase === 'DAY_SHERIFF_WITHDRAW') {
    const seat = pendingWithdrawals(state())[0];
    if (seat === undefined) break;
    record = await submitOrThrow(registry, session, record, {
      type: 'SHERIFF_WITHDRAW',
      ts: 1,
      seat,
      withdraw: false,
    });
  }
  expect(state().phase).toBe('DAY_SHERIFF_VOTE');
  const voters = pendingSheriffVoters(state());
  for (let index = 0; index < voters.length; index += 1) {
    const seat = voters[index];
    if (seat === undefined) continue;
    const voteTarget =
      target === 'DAY_SHERIFF_PK' ? (index < 2 ? 2 : index < 4 ? 3 : 'abstain') : 2;
    record = await submitOrThrow(registry, session, record, {
      type: 'SHERIFF_VOTE',
      ts: 1,
      seat,
      target: voteTarget,
    });
  }
  if (target === 'DAY_SHERIFF_PK') {
    expect(state().phase).toBe('DAY_SHERIFF_PK');
    return { store, registry, session, record, bus, seen, output, runOnce };
  }

  if (state().phase === 'DAY_LAST_WORDS') {
    record = await skipLastWordsInRegistry(registry, session, record);
  }
  expect(state().phase).toBe('DAY_SHERIFF_ORDER');
  const option = sheriffOrderOptions(state())[0];
  if (option === undefined) throw new Error('警长定序没有选项');
  record = await submitOrThrow(registry, session, record, {
    type: 'SHERIFF_ORDER',
    ts: 1,
    seat: 2,
    startSeat: option.startSeat,
    direction: option.direction,
  });
  expect(state().phase).toBe('DAY_SPEECH');
  while (state().phase === 'DAY_SPEECH') {
    const seat = currentSpeaker(state());
    if (seat === undefined) break;
    record = await submitOrThrow(registry, session, record, { type: 'SPEECH_SKIP', ts: 1, seat });
  }
  expect(state().phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
  return { store, registry, session, record, bus, seen, output, runOnce };
}

async function phaseFixture(
  phase:
    | 'DAY_SPEECH'
    | 'DAY_PK_SPEECH'
    | 'DAY_LAST_WORDS'
    | 'DAY_SHERIFF_SPEECH'
    | 'DAY_SHERIFF_PK'
    | 'DAY_SHERIFF_FINAL_SPEECH',
) {
  if (phase === 'DAY_SPEECH') {
    const fixture = await reachDaySpeech();
    let record = fixture.record;
    const state = fixture.registry.stateOf(record);
    const playerSeat = record.playerSeat as number;
    if (currentSpeaker(state) === playerSeat) {
      record = await submitOrThrow(fixture.registry, fixture.session, record, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat: playerSeat,
      });
    }
    const speaker = currentSpeaker(fixture.registry.stateOf(record));
    if (speaker === undefined) throw new Error('没有 AI 发言人');
    return { ...fixture, record, speaker };
  }
  if (phase === 'DAY_PK_SPEECH') {
    const fixture = await reachDaySpeech();
    let record = fixture.record;
    const stateOf = () => fixture.registry.stateOf(record);
    while (stateOf().phase === 'DAY_SPEECH') {
      const seat = currentSpeaker(stateOf());
      if (seat === undefined) break;
      record = await submitOrThrow(fixture.registry, fixture.session, record, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat,
      });
    }
    expect(stateOf().phase).toBe('DAY_VOTE');
    const alive = stateOf()
      .seats.filter((seat) => seat.alive)
      .map((seat) => seat.seat)
      .sort((a, b) => a - b);
    const first = alive[0];
    const second = alive[1];
    if (first === undefined || second === undefined) throw new Error('人数不够');
    for (let index = 0; index < alive.length; index += 1) {
      const voter = alive[index];
      if (voter === undefined || stateOf().phase !== 'DAY_VOTE') continue;
      record = await submitOrThrow(fixture.registry, fixture.session, record, {
        type: 'VOTE',
        ts: 1,
        seat: voter,
        target: index % 2 === 0 ? first : second,
      });
    }
    expect(stateOf().phase).toBe('DAY_PK_SPEECH');
    const playerSeat = record.playerSeat as number;
    if (currentSpeaker(stateOf()) === playerSeat) {
      record = await submitOrThrow(fixture.registry, fixture.session, record, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat: playerSeat,
      });
    }
    const speaker = currentSpeaker(stateOf());
    if (speaker === undefined) throw new Error('PK 没有 AI 发言人');
    expect(speaker).not.toBe(playerSeat);
    return { ...fixture, record, speaker };
  }
  if (phase === 'DAY_LAST_WORDS') {
    const night = await nightToSheriffSignup(15, 2);
    const record = await skipSheriffElectionInRegistry(
      night.registry,
      night.session,
      night.record,
      { skipLastWords: false },
    );
    expect(night.registry.stateOf(record).phase).toBe('DAY_LAST_WORDS');
    const state = night.registry.stateOf(record);
    const speaker = state.lastWords?.seats.find(
      (seat) => !(state.lastWords?.spoken ?? []).includes(seat),
    );
    if (speaker === undefined) throw new Error('没有遗言发言人');
    expect(speaker).not.toBe(2);
    const observed = observeGame(record.gameId);
    return {
      registry: night.registry,
      session: night.session,
      record,
      bus: observed.bus,
      seen: observed.seen,
      output: observed.output,
      speaker,
    };
  }
  const fixture = await sheriffFixture(phase);
  const speaker =
    phase === 'DAY_SHERIFF_FINAL_SPEECH'
      ? 2
      : nextSheriffSpeaker(fixture.registry.stateOf(fixture.record));
  if (speaker === undefined) throw new Error('警长相位没有发言人');
  return { ...fixture, speaker };
}

async function runOneDegraded(
  registry: GameRegistry,
  session: SessionRecord,
  record: GameRecord,
  output: SseOutputChannel,
) {
  return runGame({
    registry,
    session,
    gameId: record.gameId,
    input: skipInput(),
    output,
    maxSteps: 1,
    decide: async () => ({ action: undefined, degraded: true }),
  });
}

describe('C-272 · 生产 token 流式：thinking → delta → done', () => {
  it('runGame 把 onSpeechDelta 与 thinking 接到真实 SSE 总线（id = SPEECH.seq）', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    const decided: number[] = [];

    const result = await runGame({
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
        return { action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '你好' } };
      },
    });

    expect(decided).toEqual([3]);
    const speech = result.record.events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { text?: string }).text === '你好',
    );
    expect(speech).toBeDefined();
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

describe('RFC-010 C1 · 系统代发首见署名与同席同文真实发言', () => {
  it('首见：done 在 DEGRADED 追加前就带 speechSource=system，降级以 speechSeq 关联原发言', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      decide: async () => ({ action: undefined, degraded: true }),
    });

    const events = result.record.events;
    const speech = events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
    );
    const degraded = events.find(
      (event) => event.type === 'DEGRADED' && (event.payload as { seat?: number }).seat === 3,
    );
    if (speech === undefined || degraded === undefined) throw new Error('缺少发言或降级事件');
    const speechPayload = speech.payload as {
      seat?: number;
      text?: string;
      speechSource?: string;
    };
    const degradedPayload = degraded.payload as {
      seat?: number;
      phase?: string;
      fallbackText?: string;
      speechSeq?: number;
    };

    expect(speechPayload.seat).toBe(3);
    expect(speechPayload.speechSource).toBe('system');
    expect((speechPayload.text ?? '').length).toBeLessThanOrEqual(10);
    expect(degraded.seq).toBeGreaterThan(speech.seq);
    expect(degradedPayload).toMatchObject({
      seat: 3,
      phase: 'DAY_SPEECH',
      fallbackText: speechPayload.text,
      speechSeq: speech.seq,
    });

    const done = seen.find((message) => message.type === 'done' && message.id === speech.seq);
    const degradedMessage = seen.find((message) => message.type === 'degraded');
    if (done === undefined || degradedMessage === undefined) throw new Error('缺少终稿或降级消息');
    expect(done).toMatchObject({
      type: 'done',
      id: speech.seq,
      seat: 3,
      text: speechPayload.text,
    });
    expect(extended(done).speechSource).toBe('system');
    expect(extended(done).speechSeq).toBeUndefined();
    expect(degradedMessage).toMatchObject({
      type: 'degraded',
      id: degraded.seq,
      seat: 3,
      phase: 'DAY_SPEECH',
      fallbackText: speechPayload.text,
    });
    expect(extended(degradedMessage).speechSeq).toBe(speech.seq);
    // 终稿先于降级消息发布：首次可见时不能等 DEGRADED 落地才归成系统代发。
    expect(seen.indexOf(done)).toBeLessThan(seen.indexOf(degradedMessage));
  });

  it('正常对照：自主发言标 speaker，主动过麦不产生 done / degraded', async () => {
    const normal = await reachDaySpeech();
    const result = await runGame({
      registry: normal.registry,
      session: normal.session,
      input: skipInput(),
      output: normal.output,
      maxSteps: 2,
      decide: async ({ seat }) => ({
        action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '我先过。' },
      }),
    });
    const speech = result.record.events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
    );
    if (speech === undefined) throw new Error('缺少正常发言');
    expect(speech.payload).toMatchObject({ seat: 3, text: '我先过。', speechSource: 'speaker' });
    expect(result.record.events.some((event) => event.type === 'DEGRADED')).toBe(false);
    const done = normal.seen.find((message) => message.type === 'done');
    if (done === undefined) throw new Error('缺少终稿');
    expect(done).toMatchObject({ type: 'done', id: speech.seq, seat: 3, text: '我先过。' });
    expect(extended(done).speechSource).toBe('speaker');
    expect(extended(done).speechSeq).toBeUndefined();
    expect(normal.seen.some((message) => message.type === 'degraded')).toBe(false);

    const skip = await reachDaySpeech();
    const skipped = await runGame({
      registry: skip.registry,
      session: skip.session,
      input: skipInput(),
      output: skip.output,
      maxSteps: 2,
      decide: async ({ seat }) => ({
        action: { type: 'SPEECH_SKIP', ts: 1, seat: seat as never },
      }),
    });
    expect(
      skipped.record.events.some(
        (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
      ),
    ).toBe(false);
    expect(skipped.record.events.some((event) => event.type === 'DEGRADED')).toBe(false);
    expect(skip.seen.some((message) => message.type === 'done')).toBe(false);
    expect(skip.seen.some((message) => message.type === 'degraded')).toBe(false);
  });

  it.each([
    ['DAY_SPEECH', 'SPEECH'],
    ['DAY_PK_SPEECH', 'SPEECH'],
    ['DAY_LAST_WORDS', 'LAST_WORDS'],
    ['DAY_SHERIFF_SPEECH', 'SHERIFF_SPEECH'],
    ['DAY_SHERIFF_PK', 'SHERIFF_SPEECH'],
    ['DAY_SHERIFF_FINAL_SPEECH', 'SPEECH'],
  ] as const)('六类发言 %s：%s 生产写入即带 system 来源并关联独立降级序号', async (phase, type) => {
    const fixture = await phaseFixture(phase);
    const before = fixture.seen.length;
    const priorMax = fixture.record.events.at(-1)?.seq ?? 0;
    const result = await runOneDegraded(
      fixture.registry,
      fixture.session,
      fixture.record,
      fixture.output,
    );
    const newEvents = result.record.events.filter((event) => event.seq > priorMax);
    const speech = newEvents.find(
      (event) =>
        event.type === type && (event.payload as { seat?: number }).seat === fixture.speaker,
    );
    const degraded = newEvents.find(
      (event) =>
        event.type === 'DEGRADED' && (event.payload as { seat?: number }).seat === fixture.speaker,
    );
    if (speech === undefined || degraded === undefined) throw new Error('缺少发言或降级事件');
    const speechPayload = speech.payload as {
      seat?: number;
      text?: string;
      speechSource?: string;
    };
    const degradedPayload = degraded.payload as {
      seat?: number;
      phase?: string;
      fallbackText?: string;
      speechSeq?: number;
    };
    expect(speechPayload.seat).toBe(fixture.speaker);
    expect(speechPayload.speechSource).toBe('system');
    expect((speechPayload.text ?? '').length).toBeLessThanOrEqual(10);
    expect(degradedPayload).toMatchObject({
      seat: fixture.speaker,
      phase,
      fallbackText: speechPayload.text,
      speechSeq: speech.seq,
    });
    expect(degraded.seq).toBeGreaterThan(speech.seq);

    const messages = fixture.seen.slice(before);
    const done = messages.find((message) => message.type === 'done' && message.id === speech.seq);
    const degradedMessage = messages.find((message) => message.type === 'degraded');
    if (done === undefined || degradedMessage === undefined) throw new Error('缺少流消息');
    expect(done).toMatchObject({
      type: 'done',
      id: speech.seq,
      seat: fixture.speaker,
      text: speechPayload.text,
    });
    expect(extended(done).speechSource).toBe('system');
    expect(degradedMessage).toMatchObject({
      type: 'degraded',
      id: degraded.seq,
      seat: fixture.speaker,
      phase,
      fallbackText: speechPayload.text,
    });
    expect(extended(degradedMessage).speechSeq).toBe(speech.seq);
  });

  it('同一席同文真实发言：前一轮保持 speaker，后一轮系统代发只关联自己的 speechSeq', async () => {
    const fixture = await sheriffFixture('DAY_SHERIFF_FINAL_SPEECH', {
      firstSpeakerText: '我先过。',
    });
    const realSpeech = fixture.record.events.find(
      (event) => event.type === 'SHERIFF_SPEECH' && (event.payload as { seat?: number }).seat === 2,
    );
    if (realSpeech === undefined) throw new Error('缺少真实发言');
    expect(realSpeech.payload).toMatchObject({
      seat: 2,
      text: '我先过。',
      speechSource: 'speaker',
    });
    const realDone = fixture.seen.find(
      (message) => message.type === 'done' && message.id === realSpeech.seq,
    );
    if (realDone === undefined) throw new Error('缺少真实终稿消息');
    expect(extended(realDone).speechSource).toBe('speaker');

    const before = fixture.seen.length;
    const priorMax = fixture.record.events.at(-1)?.seq ?? 0;
    const result = await runOneDegraded(
      fixture.registry,
      fixture.session,
      fixture.record,
      fixture.output,
    );
    const newEvents = result.record.events.filter((event) => event.seq > priorMax);
    const fallbackSpeech = newEvents.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 2,
    );
    const degraded = newEvents.find((event) => event.type === 'DEGRADED');
    if (fallbackSpeech === undefined || degraded === undefined) throw new Error('缺少系统代发');
    expect(fallbackSpeech.payload).toMatchObject({
      seat: 2,
      text: '我先过。',
      speechSource: 'system',
    });
    expect(degraded.payload).toMatchObject({
      seat: 2,
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
      fallbackText: '我先过。',
      speechSeq: fallbackSpeech.seq,
    });
    expect(fallbackSpeech.seq).not.toBe(realSpeech.seq);
    expect(realSpeech.payload).toMatchObject({
      seat: 2,
      text: '我先过。',
      speechSource: 'speaker',
    });
    expect(realSpeech.payload).not.toHaveProperty('speechSeq');

    const committed = committedMessages(result.record, fixture.registry.stateOf(result.record));
    const doneMessages = committed.filter((message) => message.type === 'done');
    expect(doneMessages).toHaveLength(2);
    expect(doneMessages[0]).toMatchObject({
      type: 'done',
      id: realSpeech.seq,
      seat: 2,
      text: '我先过。',
    });
    expect(extended(doneMessages[0]).speechSource).toBe('speaker');
    expect(doneMessages[1]).toMatchObject({
      type: 'done',
      id: fallbackSpeech.seq,
      seat: 2,
      text: '我先过。',
    });
    expect(extended(doneMessages[1]).speechSource).toBe('system');
    const degradedMessage = committed.find((message) => message.type === 'degraded');
    if (degradedMessage === undefined) throw new Error('缺少回放降级消息');
    expect(degradedMessage).toMatchObject({
      id: degraded.seq,
      seat: 2,
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
      fallbackText: '我先过。',
    });
    expect(extended(degradedMessage).speechSeq).toBe(fallbackSpeech.seq);
    const messages = fixture.seen.slice(before);
    const fallbackDone = messages.find((message) => message.type === 'done');
    if (fallbackDone === undefined) throw new Error('缺少系统代发终稿消息');
    expect(extended(fallbackDone).speechSource).toBe('system');
  });
});

describe('RFC-010 C1 · 失败草稿与连续三次最终补位后的恢复', () => {
  it('模型失败：草稿只作为临时 delta，不进入事件流或复盘；最终 done 以短句替换', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    let late: ((text: string) => void) | undefined;
    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      decide: async ({ onSpeechDelta }) => {
        late = onSpeechDelta;
        onSpeechDelta?.('草稿前半');
        onSpeechDelta?.('草稿后半');
        return { action: undefined, degraded: true };
      },
    });
    const events = result.record.events;
    expect(JSON.stringify(events)).not.toContain('草稿');
    const speech = events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
    );
    const degraded = events.find(
      (event) => event.type === 'DEGRADED' && (event.payload as { seat?: number }).seat === 3,
    );
    if (speech === undefined || degraded === undefined) throw new Error('缺少最终短句或降级');
    const fallbackText = (speech.payload as { text?: string }).text ?? '';
    expect(fallbackText.length).toBeLessThanOrEqual(10);
    expect(speech.payload).toMatchObject({ speechSource: 'system' });
    expect(degraded.payload).toMatchObject({ speechSeq: speech.seq, fallbackText });
    const types = seen.map((message) => message.type);
    expect(types).toEqual(['thinking', 'delta', 'delta', 'done', 'degraded']);
    const done = seen.find((message) => message.type === 'done');
    if (done === undefined) throw new Error('缺少终稿');
    expect(done).toMatchObject({ type: 'done', id: speech.seq, text: fallbackText });
    expect(extended(done).speechSource).toBe('system');
    const beforeLate = seen.length;
    late?.('迟到草稿');
    expect(seen).toHaveLength(beforeLate);
    expect(seen.some((message) => message.type === 'delta' && message.text.includes('迟到'))).toBe(
      false,
    );
    let state = initialStreamState;
    for (const message of seen) state = streamReducer(state, message, 1);
    expect(state.text).toBe(fallbackText);
    expect(state.phase).toBe('degraded');
    expect(state.lastId).toBe(degraded.seq);
    const snapshot = buildReplaySnapshot(registry.stateOf(result.record), events, {
      gameId: result.record.gameId,
      seed: 15,
      finishedAt: 0,
    });
    expect(JSON.stringify(snapshot)).not.toContain('草稿');
    expect(snapshot.degraded).toContain(degraded.seq);
  });

  it('动作被拒：被拒草稿不落成原话，重选失败后只保留最终短句与关联降级', async () => {
    const { registry, session, seen, output } = await reachDaySpeech();
    let calls = 0;
    const result = await runGame({
      registry,
      session,
      input: skipInput(),
      output,
      maxSteps: 2,
      decide: async ({ seat, onSpeechDelta }) => {
        calls += 1;
        if (calls === 1) {
          onSpeechDelta?.('被拒草稿');
          return {
            action: {
              type: 'SPEECH',
              ts: 1,
              seat: (seat === 3 ? 4 : 3) as never,
              text: '被拒草稿',
            },
          };
        }
        return { action: undefined, degraded: true };
      },
    });
    expect(calls).toBe(2);
    const events = result.record.events;
    expect(JSON.stringify(events)).not.toContain('被拒草稿');
    const speech = events.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === 3,
    );
    const degraded = events.find(
      (event) => event.type === 'DEGRADED' && (event.payload as { seat?: number }).seat === 3,
    );
    if (speech === undefined || degraded === undefined) throw new Error('缺少最终短句或降级');
    expect(speech.payload).toMatchObject({ speechSource: 'system' });
    expect(degraded.payload).toMatchObject({
      speechSeq: speech.seq,
      fallbackText: (speech.payload as { text?: string }).text,
    });
    expect(seen.some((message) => message.type === 'done' && message.text === '被拒草稿')).toBe(
      false,
    );
    expect(seen.some((message) => message.type === 'degraded')).toBe(true);
  });

  it.each([false, true])(
    '连续补位第 3 次告警，成功清零后从 1 重计，刷新可还原（中途重进 %s）',
    async (restart) => {
      const { registry, session, record: start, seen, output } = await reachDaySpeech();
      const record = await submitOrThrow(registry, session, start, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat: 2,
      });
      const before = seen.length;
      let calls = 0;
      const advance = (maxSteps: number) =>
        runGame({
          registry,
          session,
          gameId: record.gameId,
          input: skipInput(),
          output,
          maxSteps,
          decide: async ({ seat }) => {
            calls += 1;
            if (calls === 4) {
              return {
                action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '我认真说一句。' },
              };
            }
            return { action: undefined, degraded: true };
          },
        });
      if (restart) await advance(2);
      const result = await advance(restart ? 3 : 5);
      expect(calls).toBe(5);
      const priorMax = record.events.at(-1)?.seq ?? 0;
      const newEvents = result.record.events.filter((event) => event.seq > priorMax);
      const speeches = newEvents.filter((event) => event.type === 'SPEECH');
      const degradedEvents = newEvents.filter((event) => event.type === 'DEGRADED');
      expect(speeches).toHaveLength(5);
      expect(degradedEvents).toHaveLength(4);
      expect(
        speeches.map((event) => (event.payload as { speechSource?: string }).speechSource),
      ).toEqual(['system', 'system', 'system', 'speaker', 'system']);
      expect(
        degradedEvents.map((event) => (event.payload as { speechSeq?: number }).speechSeq),
      ).toEqual([speeches[0]?.seq, speeches[1]?.seq, speeches[2]?.seq, speeches[4]?.seq]);

      const messages = seen.slice(before);
      const degradedMessages = messages
        .filter((message) => message.type === 'degraded')
        .map((message) => extended(message));
      expect(degradedMessages.map((message) => message.consecutive)).toEqual([1, 2, 3, 1]);
      expect(degradedMessages.map((message) => message.speechSeq)).toEqual([
        speeches[0]?.seq,
        speeches[1]?.seq,
        speeches[2]?.seq,
        speeches[4]?.seq,
      ]);
      expect(degradedMessages.map((message) => message.id)).toEqual(
        degradedEvents.map((event) => event.seq),
      );
      const doneMessages = messages
        .filter((message) => message.type === 'done')
        .map((message) => extended(message));
      expect(doneMessages.map((message) => message.speechSource)).toEqual([
        'system',
        'system',
        'system',
        'speaker',
        'system',
      ]);
      expect(doneMessages.map((message) => message.id)).toEqual(speeches.map((event) => event.seq));
      expect(doneMessages[3]).toMatchObject({ text: '我认真说一句。' });

      const committed = committedMessages(result.record, registry.stateOf(result.record)).map(
        (message) => extended(message),
      );
      const committedDegraded = committed.filter((message) => message.type === 'degraded');
      expect(committedDegraded.map((message) => message.consecutive)).toEqual([1, 2, 3, 1]);
      expect(committedDegraded.map((message) => message.speechSeq)).toEqual([
        speeches[0]?.seq,
        speeches[1]?.seq,
        speeches[2]?.seq,
        speeches[4]?.seq,
      ]);
      expect(committedDegraded.map((message) => message.id)).toEqual(
        degradedEvents.map((event) => event.seq),
      );
      const committedDone = committed.filter((message) => message.type === 'done');
      expect(committedDone.map((message) => message.speechSource)).toEqual([
        'system',
        'system',
        'system',
        'speaker',
        'system',
      ]);
      let state = initialStreamState;
      for (const message of committed) state = streamReducer(state, message, 1);
      expect(state.warned).toBe(true);
      expect(state.text).toBe((speeches[4]?.payload as { text?: string } | undefined)?.text ?? '');
      const stable = state;
      for (const message of committed) state = streamReducer(state, message, 1);
      expect(state).toEqual(stable);
      const snapshot = buildReplaySnapshot(registry.stateOf(result.record), result.record.events, {
        gameId: result.record.gameId,
        seed: 15,
        finishedAt: 0,
      });
      for (const event of degradedEvents) expect(snapshot.degraded).toContain(event.seq);
    },
  );
});
