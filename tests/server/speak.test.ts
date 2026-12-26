import { describe, expect, it } from 'vitest';

import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { speak } from '@server/llm/speak';
import { currentSpeaker } from '@engine/phases/day';
import { skipSheriffElectionInRegistry } from '../helpers/sheriff';
import type { StreamMessage } from '@shared/stream';

/**
 * RFC-010 §5 AC-7 / 9 / 10 / 11 / 12 的生产侧接线（C-87）。
 *
 * 这里验证的是「一句话从生成到落盘的完整链路」：thinking → delta → 事件流 → done。
 * `bus`、`registry`、`runTurn` 三者以前各测各的，没有任何东西把它们串起来。
 */

async function setup() {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const record = await registry.createGame(session, { mode: 'slaughter-side', seed: 15 });
  const bus = new StreamBus();
  const seen: StreamMessage[] = [];
  bus.subscribe(record.gameId, (message) => seen.push(message));

  // 发言只能发生在白天：先把这一夜走完。
  let current = record;
  const stateOf = () => registry.stateOf(current);
  while (stateOf().phase === 'NIGHT_WOLF_CHAT') {
    const state = stateOf();
    const speaker = state.seats.find(
      (seat) =>
        seat.alive &&
        seat.role === 'wolf' &&
        !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
    )?.seat;
    if (speaker === undefined) break;
    const result = await registry.submit(
      session,
      current,
      { type: 'WOLF_CHAT', ts: 1, seat: speaker, text: '' } as never,
      state.seq,
    );
    if (!result.ok) throw new Error('夜聊失败');
    current = result.record;

    const ready = await registry.submit(
      session,
      current,
      { type: 'WOLF_READY', ts: 1, seat: speaker } as never,
      registry.stateOf(current).seq,
    );
    if (!ready.ok) throw new Error('准备失败');
    current = ready.record;
  }
  for (const type of ['WOLF_KILL', 'SEER_CHECK', 'WITCH_ACT'] as const) {
    const state = stateOf();
    if (
      state.phase !== 'NIGHT_WOLVES' &&
      state.phase !== 'NIGHT_SEER' &&
      state.phase !== 'NIGHT_WITCH'
    )
      break;
    const actor =
      type === 'WOLF_KILL'
        ? state.seats.find((s) => s.alive && s.role === 'wolf')?.seat
        : type === 'SEER_CHECK'
          ? state.seats.find((s) => s.alive && s.role === 'seer')?.seat
          : state.seats.find((s) => s.alive && s.role === 'witch')?.seat;
    if (actor === undefined) break;
    const action =
      type === 'WITCH_ACT'
        ? { type, ts: 1, seat: actor, potion: 'none' }
        : {
            type,
            ts: 1,
            seat: actor,
            target: state.seats.find((s) => s.alive && s.seat !== actor)?.seat,
          };
    const result = await registry.submit(session, current, action as never, state.seq);
    if (!result.ok) break;
    current = result.record;
  }

  // RFC-022：首夜结算后必须先走完竞选，才能到 `DAY_SPEECH`。全员不上警保留旧语义。
  if (registry.stateOf(current).phase === 'DAY_SHERIFF_SIGNUP') {
    current = await skipSheriffElectionInRegistry(registry, session, current);
  }

  const speaker = currentSpeaker(registry.stateOf(current));
  if (speaker === undefined) throw new Error('没有当前发言者');
  return { registry, session, record: current, bus, seen, speaker };
}

describe('AC-10 / 11 · 正常发言：thinking → delta → 落盘 SPEECH → done', () => {
  it('事件流里多出一条 SPEECH，总线上有增量与 done', async () => {
    const { registry, session, record, bus, seen, speaker } = await setup();

    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: speaker,
      attempt: async () => ({ text: '我觉得 2 号像狼', failed: false }),
      limitMs: 5_000,
    });

    if (!result.ok) throw new Error(`发言被拒：${result.code}`);
    expect(result.degraded).toBe(false);
    expect(seen[0]?.type).toBe('thinking');
    expect(seen.some((message) => message.type === 'delta')).toBe(true);
    expect(seen[seen.length - 1]?.type).toBe('done');
    expect(result.record.events.filter((event) => event.type === 'SPEECH')).toHaveLength(1);
  });
});

describe('AC-7 / 9 · 降级：DEGRADED + 短句落盘，bus 推 degraded', () => {
  it('两次失败 → 短句 ≤ 10 字、事件流里有 DEGRADED 与 SPEECH', async () => {
    const { registry, session, record, bus, seen, speaker } = await setup();

    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: speaker,
      attempt: async () => ({ text: '', failed: true }),
      limitMs: 5_000,
    });

    if (!result.ok) throw new Error(`发言被拒：${result.code}`);
    expect(result.degraded).toBe(true);
    const original = result.record.events.find((event) => event.type === 'SPEECH');
    expect(original?.payload).toMatchObject({ speechSource: 'system' });
    expect(seen.find((message) => message.type === 'done')).toMatchObject({
      id: original?.seq,
      speechSource: 'system',
    });
    expect(seen.find((message) => message.type === 'degraded')).toMatchObject({
      speechSeq: original?.seq,
    });
    expect(result.text.length).toBeLessThanOrEqual(10);
    expect(seen.some((message) => message.type === 'degraded')).toBe(true);
    expect(result.record.events.some((event) => event.type === 'DEGRADED')).toBe(true);

    // 短句真的写进了事件流 → 发言 cursor 会前进，对局不会卡住
    const speech = result.record.events.find((event) => event.type === 'SPEECH');
    expect((speech?.payload as { text?: string } | undefined)?.text).toBe(result.text);
  });
});

describe('AC-12 · 连续 3 次降级后仍尝试真实调用', () => {
  it('第 4 次仍然调用 attempt（不是全跳过）', async () => {
    const { registry, session, record, bus } = await setup();
    let calls = 0;
    let current = record;
    let degradation;
    let spoken = 0;

    // 每轮都让**当前发言者**说，否则第二句就被引擎拒绝（C-97 之后的正确语义）。
    for (let index = 0; index < 4; index += 1) {
      const currentSpeakerSeat = currentSpeaker(registry.stateOf(current));
      if (currentSpeakerSeat === undefined) break;
      const result = await speak({
        registry,
        bus,
        session,
        record: current,
        seat: currentSpeakerSeat,
        attempt: async () => {
          calls += 1;
          return { text: '', failed: true };
        },
        limitMs: 5_000,
        ...(degradation === undefined ? {} : { degradation }),
      });
      if (!result.ok) break;
      current = result.record;
      degradation = result.degradation;
      spoken += 1;
    }

    expect(spoken).toBe(4);
    expect(calls).toBe(8); // 每轮重试一次
    expect(degradation?.total).toBe(4);
  });
});

describe('C-97 · 发言必须走引擎，不能绕过相位推进', () => {
  it('8 个席位都说完后，相位从 DAY_SPEECH 前进（不会卡住）', async () => {
    const { registry, session, record, bus } = await setup();
    let current = record;
    let guard = 0;

    while (registry.stateOf(current).phase === 'DAY_SPEECH' && guard < 12) {
      guard += 1;
      const speaker = currentSpeaker(registry.stateOf(current));
      if (speaker === undefined) break;
      const result = await speak({
        registry,
        bus,
        session,
        record: current,
        seat: speaker,
        attempt: async () => ({ text: '我过了。', failed: false }),
        limitMs: 5_000,
      });
      if (!result.ok) break;
      current = result.record;
    }

    expect(registry.stateOf(current).phase).not.toBe('DAY_SPEECH');
  });
});

describe('C-97 · 引擎拒绝时不能假装成功', () => {
  it('夜晚调用返回 ok=false，且不向总线发 done', async () => {
    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side', seed: 15 });
    const bus = new StreamBus();
    const seen: StreamMessage[] = [];
    bus.subscribe(record.gameId, (message) => seen.push(message));

    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: 1 as never,
      attempt: async () => ({ text: '我说话', failed: false }),
      limitMs: 5_000,
    });

    expect(result.ok).toBe(false);
    expect(seen.filter((message) => message.type === 'done')).toHaveLength(0);
    expect(result.record.events.filter((event) => event.type === 'SPEECH')).toHaveLength(0);
  });

  it('非当前发言者返回 ok=false', async () => {
    const { registry, session, record, bus, speaker } = await setup();
    const other = registry.stateOf(record).seats.find((seat) => seat.seat !== speaker)?.seat;
    if (other === undefined) throw new Error('没有别的席位');

    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: other,
      attempt: async () => ({ text: '我插一句', failed: false }),
      limitMs: 5_000,
    });

    expect(result.ok).toBe(false);
  });
});

describe('C-97 · 降级发言也走引擎，能推进发言顺序', () => {
  it('降级一轮之后，当前发言者换人', async () => {
    const { registry, session, record, bus, speaker } = await setup();
    const before = registry.stateOf(record).speech?.spoken.length ?? 0;

    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: speaker,
      attempt: async () => ({ text: '', failed: true }),
      limitMs: 5_000,
    });
    if (!result.ok) throw new Error(`发言被拒：${result.code}`);

    const after = registry.stateOf(result.record).speech?.spoken.length ?? 0;
    expect(after).toBe(before + 1);
  });
});

describe('C-97 · 最后一位席位降级时也要推进相位', () => {
  it('7 位正常 + 最后一位降级 → 相位离开 DAY_SPEECH 且 seq 连续', async () => {
    const { registry, session, record, bus } = await setup();
    let current = record;
    const seats = registry
      .stateOf(record)
      .seats.filter((seat) => seat.alive)
      .map((seat) => seat.seat);
    const total = seats.length;
    let index = 0;

    while (registry.stateOf(current).phase === 'DAY_SPEECH' && index < total + 2) {
      const speaker = currentSpeaker(registry.stateOf(current));
      if (speaker === undefined) break;
      const isLast = index === total - 1;
      const result = await speak({
        registry,
        bus,
        session,
        record: current,
        seat: speaker,
        attempt: async () =>
          isLast ? { text: '', failed: true } : { text: '我过了。', failed: false },
        limitMs: 5_000,
      });
      if (!result.ok) throw new Error(`发言被拒：${result.code}`);
      current = result.record;
      index += 1;
    }

    const state = registry.stateOf(current);
    expect(state.phase).not.toBe('DAY_SPEECH');

    // seq 必须连续（降级事件插在中途也不能跳号）
    const seqs = current.events.map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_seq, position) => position + 1));
  });
});

describe('C-98 · 降级消息的 id 必须等于 DEGRADED 事件的 seq', () => {
  it('普通席位：done = SPEECH.seq，degraded = DEGRADED.seq', async () => {
    const { registry, session, record, bus, seen } = await setup();
    const result = await speak({
      registry,
      bus,
      session,
      record,
      seat: currentSpeaker(registry.stateOf(record)) as never,
      attempt: async () => ({ text: '', failed: true }),
      limitMs: 5_000,
    });
    if (!result.ok) throw new Error('发言被拒');

    const speech = result.record.events.find((event) => event.type === 'SPEECH');
    const degraded = result.record.events.find((event) => event.type === 'DEGRADED');
    const done = seen.find((message) => message.type === 'done');
    const degradedMessage = seen.find((message) => message.type === 'degraded');

    expect(done?.id).toBe(speech?.seq);
    expect(degradedMessage?.id).toBe(degraded?.seq);
  });

  it('最后一位降级：PHASE_CHANGED 占号后 degraded 仍指向 DEGRADED 事件', async () => {
    const { registry, session, record, bus, seen } = await setup();
    let current = record;

    // 把当天所有席位都说完，最后一位走降级
    for (let guard = 0; guard < 20; guard += 1) {
      const state = registry.stateOf(current);
      if (state.phase !== 'DAY_SPEECH') break;
      const speaker = currentSpeaker(state);
      if (speaker === undefined) break;
      const alive = state.seats.filter((seat) => seat.alive).length;
      const spoken = state.speech?.spoken.length ?? 0;
      const isLast = spoken === alive - 1;

      const result = await speak({
        registry,
        bus,
        session,
        record: current,
        seat: speaker,
        attempt: async () =>
          isLast ? { text: '', failed: true } : { text: '我过了。', failed: false },
        limitMs: 5_000,
      });
      if (!result.ok) throw new Error('发言被拒');
      current = result.record;
    }

    const degraded = current.events.find((event) => event.type === 'DEGRADED');
    const degradedMessage = seen.filter((message) => message.type === 'degraded').pop();

    expect(degraded).toBeDefined();
    expect(degradedMessage?.id).toBe(degraded?.seq);
  });
});
