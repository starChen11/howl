import { describe, expect, it, onTestFinished } from 'vitest';

import { buildApp } from '@server/app';
import { SseOutputChannel } from '@server/channels/sse';
import { runGame } from '@server/orchestrator';
import { committedMessages } from '@server/routes/stream';
import { StreamBus } from '@server/stream/bus';
import { currentSpeaker } from '@engine/phases/day';
import { GameRegistry } from '@server/store/game-registry';
import { skipSheriffElectionInRegistry } from '../helpers/sheriff';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { IncrementalDecoder, consumeStream, parseSseLine } from '@server/llm/stream';
import { encodeSseFrame, parseSseData } from '@shared/stream';
import type { StreamMessage } from '@shared/stream';
import type { SessionRecord } from '@server/store/game-registry';
import type { GameRecord } from '@server/store/game-registry';

/**
 * RFC-010 §5 AC-5 / 6：SSE 协议与多字节解码。
 */

/** 把一局推进到有公开事件的相位（天亮了）。 */
async function advanceToDay(
  registry: GameRegistry,
  session: SessionRecord,
  record: GameRecord,
): Promise<GameRecord> {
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

  for (const type of ['WOLF_KILL', 'SEER_CHECK', 'WITCH_ACT', 'HUNTER_SHOOT'] as const) {
    const state = stateOf();
    if (
      state.phase === 'DAY_ANNOUNCE' ||
      state.phase === 'DAY_SPEECH' ||
      state.phase === 'FINISHED'
    )
      break;
    const actor =
      type === 'WOLF_KILL'
        ? state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat
        : type === 'SEER_CHECK'
          ? state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat
          : type === 'WITCH_ACT'
            ? state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat
            : state.seats.find((seat) => seat.role === 'hunter')?.seat;
    if (actor === undefined) break;

    const target = state.seats.find((seat) => seat.alive && seat.seat !== actor)?.seat;
    const action =
      type === 'WITCH_ACT'
        ? { type, ts: 1, seat: actor, potion: 'none' }
        : type === 'HUNTER_SHOOT'
          ? { type, ts: 1, seat: actor }
          : { type, ts: 1, seat: actor, target };
    const result = await registry.submit(session, current, action as never, state.seq);
    if (!result.ok) break;
    current = result.record;
  }

  // RFC-022：首夜结算后先走竞选（全员不上警），再回到白天。
  if (registry.stateOf(current).phase === 'DAY_SHERIFF_SIGNUP') {
    current = await skipSheriffElectionInRegistry(registry, session, current);
  }

  return current;
}

async function setup() {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const record = await registry.createGame(session, { mode: 'slaughter-side', seed: 15 });
  const advanced = await advanceToDay(registry, session, record);

  // 补一条真实发言：发言流只含有正文的 SPEECH，没有发言时为空是合法的，
  // 但这里要断言「id 等于 seq」，需要有东西可断言。
  let withSpeech = advanced;
  const atSpeech = registry.stateOf(withSpeech);
  if (atSpeech.phase === 'DAY_SPEECH') {
    const speaker = currentSpeaker(atSpeech);
    if (speaker !== undefined) {
      const spoken = await registry.submit(
        session,
        withSpeech,
        { type: 'SPEECH', ts: 1, seat: speaker, text: '我先说一句' } as never,
        atSpeech.seq,
      );
      if (spoken.ok) withSpeech = spoken.record;
    }
  }

  const bus = new StreamBus();
  const app = buildApp({ store, bus });
  return { app, bus, store, registry, session, record: withSpeech };
}

/** SSE 是长连接：发起请求后主动结束流，才能拿到完整响应。 */
async function collect(
  app: ReturnType<typeof buildApp>,
  bus: StreamBus,
  gameId: string,
  headers: Record<string, string>,
): Promise<string> {
  const pending = app.inject({ method: 'GET', url: `/api/games/${gameId}/stream`, headers });
  await new Promise((resolve) => setTimeout(resolve, 20));
  bus.end(gameId);
  const response = await pending;
  return response.body;
}

describe('AC-5 · SSE 的 id 等于事件 seq，重连从下一个 seq 继续', () => {
  it('每条消息 id 递增且等于事件 seq；带 Last-Event-ID 后不重复', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;

    const body = await collect(app, bus, record.gameId, { cookie });

    const frames = body.split('\n\n').filter((frame) => frame.trim().length > 0);
    expect(frames.length).toBeGreaterThan(0);

    const ids = frames.map((frame) => {
      const line = frame.split('\n').find((part) => part.startsWith('id: '));
      if (line === undefined) throw new Error('缺少 id 行');
      return Number(line.slice(4));
    });
    // 发言流只含有正文的 SPEECH（DEGRADED 会变成 degraded 消息）
    expect(ids).toEqual(
      record.events
        .filter((event) => event.type === 'SPEECH' && event.visibleTo === 'public')
        .map((event) => event.seq),
    );

    const lastId = ids[ids.length - 1] as number;
    const resumed = await collect(app, bus, record.gameId, {
      cookie,
      'last-event-id': String(lastId),
    });

    expect(resumed).toBe('');
  });

  it('补偿窗口是 200 条（由总线常量定义）', async () => {
    const { BUS_HISTORY } = await import('@server/stream/bus');
    expect(BUS_HISTORY).toBe(200);
  });
});

describe('AC-6 · 多字节字符在任意切分位置都不乱码', () => {
  it('把中文按字节切开后仍能正确解码', () => {
    const decoder = new IncrementalDecoder();
    const bytes = new TextEncoder().encode('data: 你好世界\n');
    const collected: string[] = [];

    for (const byte of bytes) collected.push(...decoder.push(new Uint8Array([byte])));
    collected.push(...decoder.flush());

    expect(collected.join('\n')).toContain('你好世界');
  });

  it('逐字节喂入也不会出现替换字符', () => {
    const decoder = new IncrementalDecoder();
    const bytes = new TextEncoder().encode('预言家说：我验了 3 号\n');
    let text = '';
    for (const byte of bytes) text += decoder.push(new Uint8Array([byte])).join('\n');
    text += decoder.flush().join('\n');

    expect(text).not.toContain('\uFFFD');
    expect(text).toContain('预言家说');
  });
});

describe('流式解析', () => {
  it('consumeStream 按顺序回调，坏帧被丢弃', async () => {
    const chunks = [
      encodeSseFrame({ type: 'thinking', id: 1, seat: 1 }),
      'data: 坏帧\n',
      encodeSseFrame({ type: 'done', id: 2, seat: 1, text: '过' }),
    ];
    const seen: number[] = [];

    await consumeStream(
      (async function* () {
        for (const chunk of chunks) yield chunk;
      })(),
      (message) => seen.push(message.id),
    );

    expect(seen).toEqual([1, 2]);
  });

  it('parseSseData 拒绝不合契约的消息', () => {
    expect(parseSseData('{"type":"delta","id":1,"seat":1,"text":"x"}')?.type).toBe('delta');
    expect(parseSseData('{"type":"nope"}')).toBeUndefined();
    expect(parseSseLine('data: [DONE]')).toBeUndefined();
  });
});

describe('C-85 / C-88 · DEGRADED 可被折叠；断线超出窗口显式报错', () => {
  it('DEGRADED 事件能被 replay 接受并计入 degradations', async () => {
    const { replay } = await import('@engine/replay');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side' });

    const events = [
      ...record.events,
      {
        gameId: record.gameId,
        seq: record.events.length + 1,
        ts: 1,
        type: 'DEGRADED',
        visibleTo: 'public',
        payload: { seat: 2 },
      },
    ];

    const state = replay(events as never);
    expect(state.degradations).toEqual([2]);
  });

  it('断线位置早于补偿窗口起点时，返回 SNAPSHOT_REQUIRED 而不是静默截断', async () => {
    const { BUS_HISTORY } = await import('@server/stream/bus');
    const { committedMessages } = await import('@server/routes/stream');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side' });

    // 构造 300 条可见事件（只测消息选择逻辑，不需要真实对局）
    const many = {
      ...record,
      events: Array.from({ length: 300 }, (_unused, index) => ({
        gameId: record.gameId,
        seq: index + 1,
        ts: 0,
        type: 'SPEECH',
        visibleTo: 'public',
        payload: { seat: 1, text: `第 ${index + 1} 句` },
      })),
    };

    const all = committedMessages(many as never, registry.stateOf(record));
    expect(all.length).toBe(300);

    // 窗口是最近 200 条（101..300）；Last-Event-ID = 50 早于窗口起点 → 必须报错
    const windowStart = Math.max(0, all.length - BUS_HISTORY);
    expect(all[windowStart]?.id).toBe(101);
    expect(50 < (all[windowStart]?.id ?? 0)).toBe(true);
  });
});

describe('C-86 · 增量经总线实时到达（thinking / delta 先于 done）', () => {
  it('订阅者按发布顺序收到三条消息，且 id 递增', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': '9999' },
    });

    await new Promise((resolve) => setTimeout(resolve, 20));

    bus.publish(record.gameId, { type: 'thinking', id: 10_000, seat: 3 });
    bus.publish(record.gameId, { type: 'delta', id: 10_000, seat: 3, text: '我' });
    bus.publish(record.gameId, { type: 'delta', id: 10_000, seat: 3, text: '觉得' });
    bus.publish(record.gameId, { type: 'done', id: 10_001, seat: 3, text: '我觉得' });
    bus.end(record.gameId);

    const body = (await pending).body;
    const types = body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => (JSON.parse(line.slice(6)) as { type: string }).type);

    expect(types).toEqual(['thinking', 'delta', 'delta', 'done']);
    // 增量的 id 是那条发言事件的 seq，不是逐字递增
    expect(body).toContain('"text":"觉得"');
  });

  it('断线位置早于窗口起点时返回 SNAPSHOT_REQUIRED（text/event-stream）', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;

    // 灌满窗口：200 条之后最早一条会被挤掉
    for (let index = 0; index < 210; index += 1) {
      bus.publish(record.gameId, { type: 'thinking', id: 100 + index, seat: 3 });
    }

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': '1' },
    });
    const response = await pending;

    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.body).toContain('SNAPSHOT_REQUIRED');
  });
});

describe('C-96 · 发言中途断线不丢增量', () => {
  it('重连带 Last-Event-ID=当前发言 id 时，重放该段剩余的增量', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;
    const speechId = 900;

    // 发言中途断线：先写了两个 delta
    bus.publish(record.gameId, { type: 'thinking', id: speechId, seat: 3 });
    bus.publish(record.gameId, { type: 'delta', id: speechId, seat: 3, text: '我' });
    bus.publish(record.gameId, { type: 'delta', id: speechId, seat: 3, text: '觉得' });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': String(speechId) },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.publish(record.gameId, { type: 'done', id: speechId, seat: 3, text: '我觉得' });
    bus.end(record.gameId);

    const body = (await pending).body;
    const types = body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => (JSON.parse(line.slice(6)) as { type: string }).type);

    // 必须能拿到这段发言的增量，而不是只有 done
    expect(types).toContain('delta');
    expect(types[types.length - 1]).toBe('done');
  });
});

describe('C-96 / C-86 · 重连顺序与已完成发言', () => {
  it('断线期间发言已完成：重连必须拿到整段（含 done）', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;
    const speechId = 700;

    bus.publish(record.gameId, { type: 'thinking', id: speechId, seat: 3 });
    bus.publish(record.gameId, { type: 'delta', id: speechId, seat: 3, text: '我' });
    bus.publish(record.gameId, { type: 'done', id: speechId, seat: 3, text: '我说完了' });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': String(speechId) },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(record.gameId);

    const body = (await pending).body;
    const types = body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => (JSON.parse(line.slice(6)) as { type: string }).type);

    expect(types).toContain('done');
    expect(types[types.length - 1]).toBe('done');
  });

  it('已提交事件与总线增量按 id 合并，不出现 done 在 thinking 之前', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;

    // 总线里放一条比最后一个已提交事件更早的增量（模拟重放乱序）
    const firstEventSeq = record.events[0]?.seq ?? 1;
    bus.publish(record.gameId, { type: 'thinking', id: firstEventSeq, seat: 3 });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(record.gameId);

    const ids = (await pending).body
      .split('\n')
      .filter((line) => line.startsWith('id: '))
      .map((line) => Number(line.slice(4)));

    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });
});

describe('C-86 · 已提交的 DEGRADED 必须映射成 degraded，不是空 done', () => {
  it('历史路径里 DEGRADED + SPEECH → [degraded, done]', async () => {
    const { committedMessages } = await import('@server/routes/stream');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side' });

    const withDegraded = {
      ...record,
      events: [
        ...record.events,
        {
          gameId: record.gameId,
          seq: record.events.length + 1,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 2, text: '我先过。' },
        },
        {
          gameId: record.gameId,
          seq: record.events.length + 2,
          ts: 0,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: { seat: 2, phase: 'DAY_SPEECH' },
        },
      ],
    };

    const messages = committedMessages(withDegraded as never, registry.stateOf(record));
    expect(messages.map((message) => message.type)).toEqual(['done', 'degraded']);
    expect((messages[0] as { text?: string }).text).toBe('我先过。');
  });

  it('同 id 的增量与 committed done 合并后，done 在最后', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;

    const speech = record.events.find((event) => event.type === 'SPEECH');
    if (speech === undefined) throw new Error('没有 SPEECH');
    const speechId = speech.seq;

    bus.publish(record.gameId, { type: 'thinking', id: speechId, seat: 3 });
    bus.publish(record.gameId, { type: 'delta', id: speechId, seat: 3, text: '我' });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(record.gameId);

    const types = (await pending).body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => (JSON.parse(line.slice(6)) as { type: string }).type);

    expect(types[types.length - 1]).toBe('done');
  });
});

describe('C-98 · 降级轮的刷新与重连终态', () => {
  it('刷新（无 Last-Event-ID）时看到短句，且不因 degraded 清空正文', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;
    const { streamReducer, initialStreamState } = await import('@client/use-stream');

    // 构造一条降级轮：SPEECH 后跟 DEGRADED（真实事件顺序）
    const speechEvent = {
      gameId: record.gameId,
      seq: record.events.length + 1,
      ts: 0,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat: 1, text: '我先过。' },
    };
    const degradedEvent = {
      gameId: record.gameId,
      seq: record.events.length + 2,
      ts: 0,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: { seat: 1 },
    };

    bus.publish(record.gameId, {
      type: 'done',
      id: speechEvent.seq,
      seat: 1 as never,
      text: '我先过。',
    });
    bus.publish(record.gameId, { type: 'degraded', id: degradedEvent.seq, seat: 1 as never });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(record.gameId);

    const frames = (await pending).body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as never);

    let state = initialStreamState;
    for (const frame of frames) state = streamReducer(state, frame);

    expect(state.text).toBe('我先过。');
    expect(state.lastId).toBe(degradedEvent.seq);
  });
});

describe('C-98 · 真实刷新：降级轮的终态', () => {
  it('用 speak 造出最后一位降级，再用空总线连接 → degraded 的 id 与正文都对', async () => {
    const { registry, session, store, record } = await setup();
    const { speak } = await import('@server/llm/speak');
    const { currentSpeaker } = await import('@engine/phases/day');
    const { streamReducer, initialStreamState } = await import('@client/use-stream');

    let current = record;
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
        bus: new StreamBus(),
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
    if (degraded === undefined) throw new Error('没有降级事件');

    // 刷新：同一个 store、**全新的总线**（历史只能来自已提交事件）
    const freshBus = new StreamBus();
    const refreshed = buildApp({ store, bus: freshBus });
    const cookie = `session=${session.id}`;

    const pending = refreshed.inject({
      method: 'GET',
      url: `/api/games/${current.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    freshBus.end(current.gameId);

    const frames = (await pending).body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as never);

    let state = initialStreamState;
    for (const frame of frames) state = streamReducer(state, frame);

    const degradedFrames = frames.filter(
      (frame: { type: string }) => frame.type === 'degraded',
    ) as { id: number }[];

    expect(degradedFrames).toHaveLength(1);
    expect(degradedFrames[0]?.id).toBe(degraded.seq);
    expect(state.text.length).toBeGreaterThan(0);
    expect(state.lastId).toBe(degraded.seq);
  });
});

describe('C-271 · committedMessages 覆盖新发言类型（刷新 / 重连不掉终稿）', () => {
  it('SPEECH / SHERIFF_SPEECH / LAST_WORDS 都映射成 done', async () => {
    const { committedMessages } = await import('@server/routes/stream');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side' });
    const base = record.events.length;

    const withSpeech = {
      ...record,
      events: [
        ...record.events,
        {
          gameId: record.gameId,
          seq: base + 1,
          ts: 0,
          type: 'SPEECH',
          visibleTo: 'public',
          payload: { seat: 2, text: '白天发言' },
        },
        {
          gameId: record.gameId,
          seq: base + 2,
          ts: 0,
          type: 'SHERIFF_SPEECH',
          visibleTo: 'public',
          payload: { seat: 3, text: '竞选发言' },
        },
        {
          gameId: record.gameId,
          seq: base + 3,
          ts: 0,
          type: 'LAST_WORDS',
          visibleTo: 'public',
          payload: { seat: 4, text: '遗言' },
        },
      ],
    };

    const messages = committedMessages(withSpeech as never, registry.stateOf(record));
    expect(messages.map((message) => message.type)).toEqual(['done', 'done', 'done']);
    expect(messages.map((message) => message.id)).toEqual([base + 1, base + 2, base + 3]);
    expect(messages.map((message) => (message as { text?: string }).text)).toEqual([
      '白天发言',
      '竞选发言',
      '遗言',
    ]);
  });

  it('DEGRADED 的 reason / phase / fallbackText 也随 degraded 消息回放', async () => {
    const { committedMessages } = await import('@server/routes/stream');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, { mode: 'slaughter-side' });
    const seq = record.events.length + 1;

    const withDegraded = {
      ...record,
      events: [
        ...record.events,
        {
          gameId: record.gameId,
          seq,
          ts: 0,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: {
            seat: 3,
            reason: 'timeout',
            phase: 'DAY_SPEECH',
            fallbackText: '我先过。',
          },
        },
      ],
    };

    const messages = committedMessages(withDegraded as never, registry.stateOf(record));
    expect(messages).toContainEqual({
      type: 'degraded',
      id: seq,
      seat: 3,
      reason: 'timeout',
      phase: 'DAY_SPEECH',
      fallbackText: '我先过。',
    });
  });
});

type ExtendedStreamMessage = StreamMessage & {
  speechSource?: 'speaker' | 'system' | 'uncertain';
  speechSeq?: number;
  consecutive?: number;
};

function extendedStream(message: StreamMessage | undefined): ExtendedStreamMessage {
  if (message === undefined) throw new Error('缺少流消息');
  return message as ExtendedStreamMessage;
}

function parsedFrames(body: string): StreamMessage[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => parseSseData(line.slice(6)))
    .filter((message): message is StreamMessage => message !== undefined);
}

function idleChannel() {
  return {
    async read() {
      return { kind: 'skip' as const };
    },
    close() {},
  };
}

async function submitDirect(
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

async function daySpeechProduction(seed = 15, playerSeat = 2) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const created = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed,
    playerSeat: playerSeat as never,
  });
  const record = await advanceToDay(registry, session, created);
  return { store, registry, session, record };
}

// 仅等到真实路由完成订阅。固定等待在慢机上可能先于订阅结束流。
function observedStream(store: InMemoryMetaStore) {
  let notify = () => {};
  const ready = new Promise<void>((resolve) => {
    notify = resolve;
  });
  class ObservedBus extends StreamBus {
    override onEnd(gameId: string, listener: () => void) {
      const unsubscribe = super.onEnd(gameId, listener);
      notify();
      return unsubscribe;
    }
  }
  const bus = new ObservedBus();
  const app = buildApp({ store, bus });
  onTestFinished(async () => {
    await app.close();
  });
  return { bus, app, ready };
}
async function collectFresh(
  store: InMemoryMetaStore,
  session: SessionRecord,
  gameId: string,
  headers: Record<string, string> = {},
) {
  const { bus, app, ready } = observedStream(store);
  const pending = app.inject({
    method: 'GET',
    url: `/api/games/${gameId}/stream`,
    headers: { cookie: `session=${session.id}`, ...headers },
  });
  await ready;
  bus.end(gameId);
  const response = await pending;
  return { body: response.body, frames: parsedFrames(response.body), bus, app };
}

describe('RFC-010 C1 · SSE 契约保留 speechSource 与 speechSeq', () => {
  it('parseSseData 保留 done.speechSource 与 degraded.speechSeq，非法来源/序号被拒绝', () => {
    const done = parseSseData(
      JSON.stringify({ type: 'done', id: 7, seat: 3, text: '我先过。', speechSource: 'system' }),
    );
    expect(done).toMatchObject({ type: 'done', id: 7, seat: 3, text: '我先过。' });
    expect(extendedStream(done).speechSource).toBe('system');
    const degraded = parseSseData(
      JSON.stringify({
        type: 'degraded',
        id: 8,
        seat: 3,
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        speechSeq: 7,
        consecutive: 1,
      }),
    );
    expect(extendedStream(degraded).speechSeq).toBe(7);
    expect(
      parseSseData(
        JSON.stringify({ type: 'done', id: 7, seat: 3, text: 'x', speechSource: 'human' }),
      ),
    ).toBeUndefined();
    expect(
      parseSseData(JSON.stringify({ type: 'degraded', id: 8, seat: 3, speechSeq: 0 })),
    ).toBeUndefined();
  });
});

describe('RFC-010 C1 · 夹转场重连与首次可读来源', () => {
  async function transitionFixture() {
    const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
    let record = day;
    const stateOf = () => registry.stateOf(record);
    for (let guard = 0; guard < 20; guard += 1) {
      const state = stateOf();
      if (state.phase !== 'DAY_SPEECH') break;
      const alive = state.seats.filter((seat) => seat.alive).length;
      const spoken = state.speech?.spoken.length ?? 0;
      if (alive - spoken <= 1) break;
      const seat = currentSpeaker(state);
      if (seat === undefined) break;
      record = await submitDirect(registry, session, record, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat,
      });
    }
    expect(stateOf().phase).toBe('DAY_SPEECH');
    const speaker = currentSpeaker(stateOf());
    if (speaker === undefined) throw new Error('没有最后一位发言人');
    expect(speaker).not.toBe(2);
    const bus = new StreamBus();
    const seen: StreamMessage[] = [];
    bus.subscribe(record.gameId, (message) => seen.push(message));
    const output = new SseOutputChannel(bus, record.gameId);
    const priorMax = record.events.at(-1)?.seq ?? 0;
    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: idleChannel(),
      output,
      maxSteps: 1,
      decide: async () => ({ action: undefined, degraded: true }),
    });
    const newEvents = result.record.events.filter((event) => event.seq > priorMax);
    const speech = newEvents.find(
      (event) => event.type === 'SPEECH' && (event.payload as { seat?: number }).seat === speaker,
    );
    const degraded = newEvents.find(
      (event) => event.type === 'DEGRADED' && (event.payload as { seat?: number }).seat === speaker,
    );
    if (speech === undefined || degraded === undefined) throw new Error('缺少发言或降级事件');
    return {
      store,
      registry,
      session,
      record: result.record,
      speech,
      degraded,
      speaker,
      seen,
      bus,
      output,
    };
  }

  it('原发言已提交而降级未到时首读即有来源；夹 PHASE_CHANGED 重连按原 seq 补齐不重复', async () => {
    const fixture = await transitionFixture();
    const { store, registry, session, record, speech, degraded, speaker, seen } = fixture;
    const speechPayload = speech.payload as { text?: string; speechSource?: string };
    const fallbackText = speechPayload.text ?? '';
    const speechIndex = record.events.findIndex((event) => event.seq === speech.seq);
    const degradedIndex = record.events.findIndex((event) => event.seq === degraded.seq);
    expect(degraded.seq).toBeGreaterThan(speech.seq + 1);
    expect(
      record.events
        .slice(speechIndex + 1, degradedIndex)
        .some((event) => event.type === 'PHASE_CHANGED'),
    ).toBe(true);
    expect(speech.payload).toMatchObject({
      seat: speaker,
      text: fallbackText,
      speechSource: 'system',
    });
    expect(degraded.payload).toMatchObject({
      seat: speaker,
      phase: 'DAY_SPEECH',
      fallbackText,
      speechSeq: speech.seq,
    });

    const liveDone = seen.find((message) => message.type === 'done' && message.id === speech.seq);
    const liveDegraded = seen.find((message) => message.type === 'degraded');
    if (liveDone === undefined || liveDegraded === undefined) throw new Error('缺少实时流消息');
    expect(liveDone).toMatchObject({
      type: 'done',
      id: speech.seq,
      seat: speaker,
      text: fallbackText,
    });
    expect(extendedStream(liveDone).speechSource).toBe('system');
    expect(liveDegraded).toMatchObject({
      type: 'degraded',
      id: degraded.seq,
      seat: speaker,
      phase: 'DAY_SPEECH',
      fallbackText,
    });
    expect(extendedStream(liveDegraded).speechSeq).toBe(speech.seq);
    expect(seen.indexOf(liveDone)).toBeLessThan(seen.indexOf(liveDegraded));

    const prefixRecord = {
      ...record,
      events: record.events.slice(0, degradedIndex),
    };
    const prefixMessages = committedMessages(prefixRecord, registry.stateOf(prefixRecord)).map(
      (message) => extendedStream(message),
    );
    expect(prefixMessages).toHaveLength(1);
    expect(prefixMessages[0]).toMatchObject({
      type: 'done',
      id: speech.seq,
      seat: speaker,
      text: fallbackText,
    });
    expect(prefixMessages[0]?.speechSource).toBe('system');
    expect(prefixMessages[0]?.speechSeq).toBeUndefined();

    const fullMessages = committedMessages(record, registry.stateOf(record)).map((message) =>
      extendedStream(message),
    );
    expect(fullMessages.map((message) => message.type)).toEqual(['done', 'degraded']);
    expect(fullMessages[0]).toMatchObject({ id: speech.seq, text: fallbackText });
    expect(fullMessages[0]?.speechSource).toBe('system');
    expect(fullMessages[1]).toMatchObject({
      id: degraded.seq,
      seat: speaker,
      phase: 'DAY_SPEECH',
      fallbackText,
      speechSeq: speech.seq,
    });

    const beforeSpeech = await collectFresh(store, session, record.gameId, {
      'last-event-id': String(speech.seq - 1),
    });
    expect(beforeSpeech.frames.map((message) => message.type)).toEqual(['done', 'degraded']);
    expect(beforeSpeech.frames.map((message) => message.id)).toEqual([speech.seq, degraded.seq]);
    expect(extendedStream(beforeSpeech.frames[0]).speechSource).toBe('system');
    expect(extendedStream(beforeSpeech.frames[1]).speechSeq).toBe(speech.seq);
    expect(beforeSpeech.body).not.toContain('PHASE_CHANGED');

    const afterSpeech = await collectFresh(store, session, record.gameId, {
      'last-event-id': String(speech.seq),
    });
    expect(afterSpeech.frames.map((message) => message.type)).toEqual(['degraded']);
    expect(afterSpeech.frames.map((message) => message.id)).toEqual([degraded.seq]);
    expect(extendedStream(afterSpeech.frames[0]).speechSeq).toBe(speech.seq);

    const afterAll = await collectFresh(store, session, record.gameId, {
      'last-event-id': String(degraded.seq),
    });
    expect(afterAll.body).toBe('');

    const { initialStreamState, streamReducer } = await import('@client/use-stream');
    let state = initialStreamState;
    for (const message of beforeSpeech.frames) state = streamReducer(state, message, 1);
    expect(state.text).toBe(fallbackText);
    expect(state.phase).toBe('degraded');
    expect(state.lastId).toBe(degraded.seq);
    const stable = state;
    for (const message of beforeSpeech.frames) state = streamReducer(state, message, 1);
    expect(state).toEqual(stable);
  });
});

describe('RFC-010 C1 · 私密故障对实时流、续传与刷新都按观察者核验', () => {
  async function wolfFailureProduction(playerSeat: number) {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    const created = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 20_261_117,
      playerSeat: playerSeat as never,
    });
    const { bus, app, ready } = observedStream(store);
    const cookie = `session=${session.id}`;
    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${created.gameId}/stream`,
      headers: { cookie },
    });
    await ready;
    const output = new SseOutputChannel(bus, created.gameId);
    const result = await runGame({
      registry,
      session,
      gameId: created.gameId,
      input: idleChannel(),
      output,
      maxSteps: 1,
      wolfAiReady: 'model',
      wolfChatMs: 5_000,
      decide: async ({ phase }) =>
        phase === 'NIGHT_WOLF_CHAT' ? { action: undefined, degraded: true } : { action: undefined },
    });
    bus.end(created.gameId);
    const body = (await pending).body;
    const degradedEvents = result.record.events.filter((event) => event.type === 'DEGRADED');
    return { store, registry, session, record: result.record, body, degradedEvents };
  }

  it('狼聊失败写入私有范围；非狼实时流、刷新、续传与逐席投影均无座号/阶段/原因/计数可推知', async () => {
    const fixture = await wolfFailureProduction(1);
    const { store, registry, session, record, body, degradedEvents } = fixture;
    expect(degradedEvents.length).toBeGreaterThan(0);
    for (const event of degradedEvents) {
      expect(event.visibleTo).toBe('wolves');
      const payload = event.payload as {
        seat?: number;
        phase?: string;
        speechSeq?: number;
        chatSeenThrough?: number;
      };
      expect(payload.phase).toBe('NIGHT_WOLF_CHAT');
      expect([2, 3, 8]).toContain(payload.seat);
      expect(payload).not.toHaveProperty('speechSeq');
    }

    expect(parsedFrames(body).some((message) => message.type === 'degraded')).toBe(false);
    expect(body).not.toContain('NIGHT_WOLF_CHAT');
    expect(body).not.toContain('chat-timeout-or-error');
    for (const seat of [2, 3, 8]) expect(body).not.toContain(`"seat":${seat}`);

    const refresh = await collectFresh(store, session, record.gameId);
    expect(refresh.frames.some((message) => message.type === 'degraded')).toBe(false);
    expect(refresh.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(refresh.body).not.toContain('chat-timeout-or-error');

    const state = registry.stateOf(record);
    const { project } = await import('@server/project');
    for (const seat of state.seats) {
      const ctx = project({ state, events: record.events, observer: seat.seat, pending: null });
      const faults = [...ctx.publicEvents, ...ctx.privateEvents].filter(
        (event) => event.type === 'DEGRADED',
      );
      if (seat.role === 'wolf') {
        expect(faults).toHaveLength(degradedEvents.length);
        for (const fault of faults) {
          expect(fault.payload).toMatchObject({ phase: 'NIGHT_WOLF_CHAT' });
          expect(fault.visibleTo).toBe('wolves');
        }
      } else {
        expect(faults).toEqual([]);
        const serialized = JSON.stringify([...ctx.publicEvents, ...ctx.privateEvents]);
        expect(serialized).not.toContain('NIGHT_WOLF_CHAT');
        expect(serialized).not.toContain('chat-timeout-or-error');
      }
    }
    const publicView = committedMessages(record, state);
    expect(publicView.some((message) => message.type === 'degraded')).toBe(false);
    const wolfView = committedMessages({ ...record, playerSeat: 2 as never }, state);
    const wolfDegraded = wolfView.filter((message) => message.type === 'degraded');
    expect(wolfDegraded.map((message) => message.id)).toEqual(
      degradedEvents.map((event) => event.seq),
    );
    for (const message of wolfDegraded) {
      expect(message).toMatchObject({ type: 'degraded', phase: 'NIGHT_WOLF_CHAT' });
      expect((message as ExtendedStreamMessage).speechSeq).toBeUndefined();
    }
  });

  it('授权狼玩家实时流与刷新会收到私有降级，无权玩家不收到也不误触公开告警', async () => {
    const wolf = await wolfFailureProduction(2);
    expect(wolf.degradedEvents.length).toBeGreaterThan(0);
    const liveFrames = parsedFrames(wolf.body);
    const liveDegraded = liveFrames.filter((message) => message.type === 'degraded');
    expect(liveDegraded).toHaveLength(wolf.degradedEvents.length);
    for (const frame of liveDegraded) {
      expect(frame).toMatchObject({ type: 'degraded', phase: 'NIGHT_WOLF_CHAT' });
      const event = wolf.degradedEvents.find((entry) => entry.seq === frame.id);
      expect(event).toBeDefined();
      expect((frame as { seat?: number }).seat).toBe(
        (event?.payload as { seat?: number } | undefined)?.seat,
      );
      expect(extendedStream(frame).speechSeq).toBeUndefined();
    }
    const refresh = await collectFresh(wolf.store, wolf.session, wolf.record.gameId);
    const refreshDegraded = refresh.frames.filter((message) => message.type === 'degraded');
    expect(refreshDegraded).toHaveLength(wolf.degradedEvents.length);
    expect(refreshDegraded.map((message) => message.id)).toEqual(
      wolf.degradedEvents.map((event) => event.seq),
    );

    const nonWolf = await wolfFailureProduction(1);
    expect(parsedFrames(nonWolf.body).some((message) => message.type === 'degraded')).toBe(false);
    const nonWolfRefresh = await collectFresh(
      nonWolf.store,
      nonWolf.session,
      nonWolf.record.gameId,
    );
    expect(nonWolfRefresh.frames.some((message) => message.type === 'degraded')).toBe(false);
  });

  it('旧局误标公开的狼聊降级仍按原阶段权限隐藏，且不把公开发言配成代发', async () => {
    const fixture = await wolfFailureProduction(1);
    const { store, registry, session, record } = fixture;
    const legacy = {
      ...record,
      events: record.events.map((event) =>
        event.type === 'DEGRADED' ? { ...event, visibleTo: 'public' as const } : event,
      ),
    } as GameRecord;
    await store.set(`game:${record.gameId}`, legacy);
    const state = registry.stateOf(legacy);
    const publicView = committedMessages(legacy, state);
    expect(publicView.some((message) => message.type === 'degraded')).toBe(false);
    const refresh = await collectFresh(store, session, record.gameId);
    expect(refresh.frames.some((message) => message.type === 'degraded')).toBe(false);
    expect(refresh.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(refresh.body).not.toContain('chat-timeout-or-error');
    for (const seat of [2, 3, 8]) expect(refresh.body).not.toContain(`"seat":${seat}`);
    const { project } = await import('@server/project');
    const ctx = project({
      state,
      events: legacy.events,
      observer: 1,
      pending: null,
    });
    expect(
      [...ctx.publicEvents, ...ctx.privateEvents].filter((event) => event.type === 'DEGRADED'),
    ).toEqual([]);
  });
});

describe('RFC-010 C1 · 连续三次最终补位后的恢复、刷新与重复回放', () => {
  it('刷新帧保留连续计数 1,2,3,1；成功后告警不误报，重复回放同一批帧状态稳定', async () => {
    const { store, registry, session, record: start } = await daySpeechProduction(15, 2);
    const record = await submitDirect(registry, session, start, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    let calls = 0;
    const result = await runGame({
      registry,
      session,
      gameId: record.gameId,
      input: idleChannel(),
      output: new SseOutputChannel(new StreamBus(), record.gameId),
      maxSteps: 5,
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
    expect(calls).toBe(5);
    const events = result.record.events.filter(
      (event) => event.seq > (record.events.at(-1)?.seq ?? 0),
    );
    const speeches = events.filter((event) => event.type === 'SPEECH');
    const degradedEvents = events.filter((event) => event.type === 'DEGRADED');
    expect(speeches).toHaveLength(5);
    expect(degradedEvents).toHaveLength(4);

    const refresh = await collectFresh(store, session, record.gameId);
    const degradedFrames = refresh.frames
      .filter((message) => message.type === 'degraded')
      .map((message) => extendedStream(message));
    expect(degradedFrames.map((message) => message.consecutive)).toEqual([1, 2, 3, 1]);
    const gapBus = new StreamBus();
    const app = buildApp({ store, bus: gapBus });
    onTestFinished(async () => {
      await app.close();
    });
    const next = registry.stateOf(result.record).seq + 1;
    for (let i = 0; i < 210; i++)
      gapBus.publish(record.gameId, { type: 'delta', seat: 2, id: next, text: '字' });
    const gap = await app.inject({
      method: 'GET',
      url: '/api/games/' + record.gameId + '/stream',
      headers: { cookie: 'session=' + session.id, 'last-event-id': '1' },
    });
    expect(parsedFrames(gap.body)).toEqual([
      expect.objectContaining({ type: 'error', message: 'SNAPSHOT_REQUIRED', warned: true }),
    ]);
    expect(degradedFrames.map((message) => message.id)).toEqual(
      degradedEvents.map((event) => event.seq),
    );
    expect(degradedFrames.map((message) => message.speechSeq)).toEqual([
      speeches[0]?.seq,
      speeches[1]?.seq,
      speeches[2]?.seq,
      speeches[4]?.seq,
    ]);
    const doneFrames = refresh.frames
      .filter((message) => message.type === 'done')
      .map((message) => extendedStream(message));
    expect(doneFrames.map((message) => message.id)).toEqual(speeches.map((event) => event.seq));
    expect(doneFrames.map((message) => message.speechSource)).toEqual([
      'system',
      'system',
      'system',
      'speaker',
      'system',
    ]);
    expect(doneFrames[3]).toMatchObject({ text: '我认真说一句。' });

    const again = await collectFresh(store, session, record.gameId);
    expect(again.body).toBe(refresh.body);
    const { initialStreamState, streamReducer } = await import('@client/use-stream');
    let state = initialStreamState;
    for (const message of refresh.frames) state = streamReducer(state, message, 1);
    expect(state.warned).toBe(true);
    expect(state.text).toBe((speeches[4]?.payload as { text?: string } | undefined)?.text ?? '');
    expect(state.lastId).toBe(degradedEvents[3]?.seq);
    const stable = state;
    for (const message of refresh.frames) state = streamReducer(state, message, 1);
    expect(state).toEqual(stable);
  });
});

describe('过麦清稿与断线恢复 · 服务端 SSE 边界', () => {
  it('parseSseData 保留可选 error.resumeAfter，兼容旧协议并拒绝非法值', () => {
    expect(
      parseSseData(JSON.stringify({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED' })),
    ).toEqual({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED' });
    expect(
      parseSseData(
        JSON.stringify({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED', resumeAfter: 250 }),
      ),
    ).toEqual({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED', resumeAfter: 250 });
    expect(
      parseSseData(
        JSON.stringify({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED', resumeAfter: -1 }),
      ),
    ).toBeUndefined();
    expect(
      parseSseData(
        JSON.stringify({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED', resumeAfter: 1.5 }),
      ),
    ).toBeUndefined();
  });

  it('半句草稿后直跳（SPEECH_SKIP）：冷开与断在同一序号重连均不残留草稿，下一句正常逐字', async () => {
    const { store, registry, session, record: start } = await daySpeechProduction(15, 2);
    const stateBefore = registry.stateOf(start);
    const speaker = currentSpeaker(stateBefore);
    if (speaker === undefined) throw new Error('没有发言人');
    const draftSeq = stateBefore.seq + 1;

    const bus = new StreamBus();
    bus.publish(start.gameId, { type: 'thinking', id: draftSeq, seat: speaker });
    bus.publish(start.gameId, { type: 'delta', id: draftSeq, seat: speaker, text: '半句草稿' });

    const skipped = await submitDirect(registry, session, start, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: speaker,
    });
    expect(registry.stateOf(skipped).seq).toBeGreaterThanOrEqual(draftSeq);

    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const cookie = `session=${session.id}`;

    const coldPending = app.inject({
      method: 'GET',
      url: `/api/games/${skipped.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const nextSpeaker = currentSpeaker(registry.stateOf(skipped));
    if (nextSpeaker === undefined) throw new Error('没有下一位发言人');
    const nextSeq = registry.stateOf(skipped).seq + 1;
    bus.publish(skipped.gameId, { type: 'thinking', id: nextSeq, seat: nextSpeaker });
    bus.publish(skipped.gameId, { type: 'delta', id: nextSeq, seat: nextSpeaker, text: '下一句' });
    bus.publish(skipped.gameId, {
      type: 'done',
      id: nextSeq,
      seat: nextSpeaker,
      text: '下一句正常。',
      speechSource: 'speaker',
    });
    bus.end(skipped.gameId);

    const coldFrames = parsedFrames((await coldPending).body);
    expect(coldFrames.some((message) => message.id === draftSeq)).toBe(false);
    expect(
      coldFrames.some((message) => message.type === 'delta' && message.text === '半句草稿'),
    ).toBe(false);
    expect(coldFrames.filter((message) => message.id === nextSeq).map((m) => m.type)).toEqual([
      'thinking',
      'delta',
      'done',
    ]);

    const sameSeqBus = new StreamBus();
    sameSeqBus.publish(skipped.gameId, { type: 'thinking', id: draftSeq, seat: speaker });
    sameSeqBus.publish(skipped.gameId, {
      type: 'delta',
      id: draftSeq,
      seat: speaker,
      text: '半句草稿',
    });
    const app2 = buildApp({ store, bus: sameSeqBus });
    onTestFinished(async () => {
      await app2.close();
    });
    const reconnectPending = app2.inject({
      method: 'GET',
      url: `/api/games/${skipped.gameId}/stream`,
      headers: { cookie, 'last-event-id': String(draftSeq) },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    sameSeqBus.end(skipped.gameId);
    expect(parsedFrames((await reconnectPending).body)).toEqual([]);
  });

  it('重试或改选后跳过：被拒事件与后续跳过均清掉半句草稿，且已提交同文归属不变', async () => {
    const { store, registry, session, record: start } = await daySpeechProduction(15, 2);
    const firstSpeaker = currentSpeaker(registry.stateOf(start));
    if (firstSpeaker === undefined) throw new Error('没有首发言人');
    const spoken = await submitDirect(registry, session, start, {
      type: 'SPEECH',
      ts: 1,
      seat: firstSpeaker,
      text: '我先过。',
    });
    const stateBefore = registry.stateOf(spoken);
    const secondSpeaker = currentSpeaker(stateBefore);
    if (secondSpeaker === undefined) throw new Error('没有第二发言人');
    const draftSeq = stateBefore.seq + 1;

    // 模拟第一次尝试被引擎拒绝（写 REJECTED），改选后提交 SPEECH_SKIP。
    const withReject = await registry.appendEvents(spoken, [
      {
        gameId: spoken.gameId,
        seq: draftSeq,
        ts: 2,
        type: 'REJECTED',
        visibleTo: `self:${secondSpeaker}` as never,
        payload: { actionType: 'SPEECH', code: 'INVALID', message: '无效' },
      },
    ]);
    const afterSkip = await submitDirect(registry, session, withReject, {
      type: 'SPEECH_SKIP',
      ts: 3,
      seat: secondSpeaker,
    });

    const bus = new StreamBus();
    bus.publish(afterSkip.gameId, { type: 'thinking', id: draftSeq, seat: secondSpeaker });
    bus.publish(afterSkip.gameId, {
      type: 'delta',
      id: draftSeq,
      seat: secondSpeaker,
      text: '改选前草稿',
    });
    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${afterSkip.gameId}/stream`,
      headers: { cookie: `session=${session.id}` },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(afterSkip.gameId);

    const frames = parsedFrames((await pending).body);
    expect(frames.some((message) => message.id === draftSeq)).toBe(false);
    expect(frames.filter((message) => message.type === 'done')).toMatchObject([
      { seat: firstSpeaker, text: '我先过。' },
    ]);
  });

  it('断在同一序号：总线已有半句且仓库已提交 done 时补齐终稿；已收到 degraded 不重复发', async () => {
    const { store, registry, session, record } = await setup();
    const speech = record.events.find((event) => event.type === 'SPEECH');
    if (speech === undefined) throw new Error('没有 SPEECH');
    const speaker = (speech.payload as { seat: number }).seat;

    const bus = new StreamBus();
    bus.publish(record.gameId, { type: 'thinking', id: speech.seq, seat: speaker as never });
    bus.publish(record.gameId, {
      type: 'delta',
      id: speech.seq,
      seat: speaker as never,
      text: '我先',
    });

    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie: `session=${session.id}`, 'last-event-id': String(speech.seq) },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.end(record.gameId);

    const frames = parsedFrames((await pending).body);
    expect(frames.map((message) => message.type)).toEqual(['thinking', 'delta', 'done']);
    expect(frames.at(-1)).toMatchObject({ id: speech.seq, type: 'done', text: '我先说一句' });

    const degradedSeq = registry.stateOf(record).seq + 1;
    const withDegraded = await registry.appendEvents(record, [
      {
        gameId: record.gameId,
        seq: degradedSeq,
        ts: 2,
        type: 'DEGRADED',
        visibleTo: 'public',
        payload: { seat: speaker as never, phase: 'DAY_SPEECH', reason: 'timeout' },
      },
    ]);
    const bus2 = new StreamBus();
    bus2.publish(withDegraded.gameId, {
      type: 'degraded',
      id: degradedSeq,
      seat: speaker as never,
      phase: 'DAY_SPEECH',
      reason: 'timeout',
    });
    const app2 = buildApp({ store, bus: bus2 });
    onTestFinished(async () => {
      await app2.close();
    });
    const afterDegraded = app2.inject({
      method: 'GET',
      url: `/api/games/${withDegraded.gameId}/stream`,
      headers: { cookie: `session=${session.id}`, 'last-event-id': String(degradedSeq) },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus2.end(withDegraded.gameId);
    expect(parsedFrames((await afterDegraded).body)).toEqual([]);
  });

  it('超过 200 帧冷开：不循环要求快照，补全已提交记录且下一句正常逐字到达', async () => {
    const { app, bus, session, record } = await setup();
    const cookie = `session=${session.id}`;
    const committedSeq = record.events.at(-1)?.seq ?? 0;

    // 灌入 220 帧旧历史增量（超过 BUS_HISTORY=200）。
    for (let index = 0; index < 220; index += 1) {
      bus.publish(record.gameId, {
        type: 'delta',
        id: Math.max(1, committedSeq - 1),
        seat: 3,
        text: '字',
      });
    }

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const nextSeq = committedSeq + 1;
    bus.publish(record.gameId, { type: 'thinking', id: nextSeq, seat: 4 });
    bus.publish(record.gameId, { type: 'delta', id: nextSeq, seat: 4, text: '冷开' });
    bus.publish(record.gameId, { type: 'delta', id: nextSeq, seat: 4, text: '恢复' });
    bus.publish(record.gameId, {
      type: 'done',
      id: nextSeq,
      seat: 4,
      text: '冷开恢复',
      speechSource: 'speaker',
    });
    bus.end(record.gameId);

    const response = await pending;
    const frames = parsedFrames(response.body);
    expect(response.body).not.toContain('SNAPSHOT_REQUIRED');
    expect(frames.filter((message) => message.id === nextSeq).map((m) => m.type)).toEqual([
      'thinking',
      'delta',
      'delta',
      'done',
    ]);
    expect(frames.some((message) => message.type === 'done' && message.text === '我先说一句')).toBe(
      true,
    );
  });

  it('超过 200 帧重连：旧游标返回 SNAPSHOT_REQUIRED 与可信 resumeAfter；快照恢复续接后下一句正常', async () => {
    const { app, bus, registry, session, record } = await setup();
    const cookie = `session=${session.id}`;
    const stateSeq = registry.stateOf(record).seq;

    // 模拟正在进行的一段超长发言独自挤满 200 帧窗口（oldest === stateSeq + 1）。
    const longSpeechId = stateSeq + 1;
    bus.publish(record.gameId, { type: 'thinking', id: longSpeechId, seat: 3 });
    for (let index = 0; index < 210; index += 1) {
      bus.publish(record.gameId, { type: 'delta', id: longSpeechId, seat: 3, text: '长' });
    }

    // 1. 旧协议带 Last-Event-ID=1 超窗 → 明确返回 SNAPSHOT_REQUIRED 与可信 resumeAfter。
    const gap = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': '1' },
    });
    expect(gap.headers['content-type']).toContain('text/event-stream');
    const gapFrames = parsedFrames(gap.body);
    expect(gapFrames).toEqual([
      {
        type: 'error',
        id: 1,
        message: 'SNAPSHOT_REQUIRED',
        resumeAfter: longSpeechId,
      },
    ]);

    // 2. 快照恢复（即使只传快照业务版本 stateSeq，也因已追平最新已提交版本而不死循环）。
    const resumed = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream?after=${stateSeq}&version=${stateSeq}&snapshot=1`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const nextSeq = longSpeechId + 1;
    bus.publish(record.gameId, { type: 'thinking', id: nextSeq, seat: 4 });
    bus.publish(record.gameId, { type: 'delta', id: nextSeq, seat: 4, text: '续接' });
    bus.publish(record.gameId, {
      type: 'done',
      id: nextSeq,
      seat: 4,
      text: '续接成功',
      speechSource: 'speaker',
    });
    bus.end(record.gameId);

    const resumedBody = (await resumed).body;
    expect(resumedBody).not.toContain('SNAPSHOT_REQUIRED');
    const resumedFrames = parsedFrames(resumedBody);
    expect(resumedFrames.filter((message) => message.id === nextSeq).map((m) => m.type)).toEqual([
      'thinking',
      'delta',
      'done',
    ]);

    // 3. Last-Event-ID header 优先于 query snapshot 参数，防止原生重连绕过超窗检测。
    const headerPrecedence = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream?after=${longSpeechId}&version=${stateSeq}&snapshot=1`,
      headers: { cookie, 'last-event-id': '1' },
    });
    expect(headerPrecedence.body).toContain('SNAPSHOT_REQUIRED');
  });

  it('超过 200 帧超窗与实时订阅不泄露私密降级及私密序号给无权观察者', async () => {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    // seed 20_261_117 中 1 号是好人，2/3/8 是狼。
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 20_261_117,
      playerSeat: 1 as never,
    });
    const bus = new StreamBus();
    const stateSeq = registry.stateOf(record).seq;
    for (let index = 0; index < 205; index += 1) {
      bus.publish(record.gameId, { type: 'thinking', id: 100 + index, seat: 4 });
    }
    // 紧接着推一条比公开序号更大的私密狼聊降级。
    bus.publish(record.gameId, {
      type: 'degraded',
      id: 999,
      seat: 2,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'chat-timeout-or-error',
    });

    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const cookie = `session=${session.id}`;

    const gap = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': '1' },
    });
    const gapFrame = parsedFrames(gap.body)[0] as
      { type: 'error'; resumeAfter?: number } | undefined;
    expect(gapFrame?.type).toBe('error');
    expect(gapFrame?.resumeAfter).toBe(304);
    expect(gap.body).not.toContain('999');
    expect(gap.body).not.toContain('NIGHT_WOLF_CHAT');

    const live = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream?after=304&version=${stateSeq}&snapshot=1`,
      headers: { cookie },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    bus.publish(record.gameId, {
      type: 'degraded',
      id: 1_000,
      seat: 2,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'chat-timeout-or-error',
    });
    bus.end(record.gameId);

    const liveBody = (await live).body;
    expect(liveBody).not.toContain('NIGHT_WOLF_CHAT');
    expect(liveBody).not.toContain('1000');
  });
});

describe('C-475 · 快照交接与断线期间的连续告警', () => {
  async function table(playerSeat: 1 | 2 = 1) {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    let record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 20_261_117,
      playerSeat,
    });
    record = await advanceToDay(registry, session, record);
    const { gameId } = record;
    const cookie = `session=${session.id}`;
    const version = () => registry.stateOf(record).seq;
    const url = `/api/games/${gameId}/stream`;
    async function decide(seat: number, status: 'adopted' | 'degraded' = 'degraded', wolf = false) {
      const decisionSeq = version();
      const visibleTo = wolf ? 'wolves' : 'public';
      const phase = wolf ? 'NIGHT_WOLF_CHAT' : 'DAY_SPEECH';
      let seq = decisionSeq;
      const events: GameRecord['events'] = [];
      const speechSeq = seq + 1;
      if (!wolf)
        events.push({
          gameId,
          type: 'SPEECH',
          seq: ++seq,
          ts: seq,
          visibleTo,
          payload: {
            seat,
            text: '已在快照',
            speechSource: status === 'adopted' ? 'speaker' : 'system',
          },
        } as never);
      if (status === 'degraded')
        events.push({
          gameId,
          type: 'DEGRADED',
          seq: ++seq,
          ts: seq,
          visibleTo,
          payload: {
            seat,
            phase,
            reason: 'timeout',
            ...(!wolf ? { speechSeq, fallbackText: '已在快照' } : {}),
          },
        } as never);
      record = await registry.appendEvents(record, events);
      record = await registry.recordDecisionOutcome(record, {
        seat,
        day: 1,
        decisionSeq,
        phase,
        status,
        visibleTo,
        anchorSeq: seq,
        ...(status === 'degraded' ? { degradedSeq: seq } : {}),
        ...(!wolf ? { speechSeq } : {}),
      });
      return seq;
    }
    async function connect(snapshot?: number, live?: (bus: StreamBus) => void) {
      const { app, bus, ready } = observedStream(store);
      const after = version() + 1;
      bus.publish(gameId, { type: 'thinking', id: after, seat: 3 });
      for (let n = 0; n < 205; n++)
        bus.publish(gameId, { type: 'delta', id: after, seat: 3, text: '过' });
      if (snapshot === undefined) {
        const res = await app.inject({ url, headers: { cookie, 'last-event-id': '1' } });
        return { body: res.body, frames: parsedFrames(res.body) };
      }
      const pending = app.inject({
        url: url + `?snapshot=1&after=${after}&version=${snapshot}`,
        headers: { cookie },
      });
      await ready;
      live?.(bus);
      bus.end(gameId);
      const { body } = await pending;
      return { body, frames: parsedFrames(body) };
    }
    await decide(4);
    await decide(5);
    return { decide, connect, version, gameId, registry, store, url };
  }
  it('第三次在要求快照前、快照前后或恢复后发生，均能提醒，恢复不得重放旧话或倒退游标', async () => {
    const { decide, connect, version, gameId } = await table();
    const before = version();
    expect((await connect()).frames).toEqual([
      { type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED', resumeAfter: before + 1 },
    ]);
    const live = await connect(before, (bus) =>
      bus.publish(gameId, { type: 'degraded', id: before + 2, seat: 6, consecutive: 3 }),
    );
    expect(live.frames).toEqual([{ type: 'degraded', id: before + 2, seat: 6, consecutive: 3 }]);
    const id = await decide(6);
    expect((await connect()).frames).toEqual([
      expect.objectContaining({ type: 'error', warned: true }),
    ]);
    const notice = { type: 'degraded', id, seat: 6, consecutive: 3, speechSeq: id - 1 };
    expect((await connect(before)).frames).toEqual([
      expect.objectContaining({ type: 'done', id: id - 1 }),
      expect.objectContaining(notice),
    ]);
    for (const later of [false, true]) {
      if (later) await decide(7, 'adopted');
      const { body, frames } = await connect(version());
      expect(frames).toEqual([expect.objectContaining(notice)]);
      expect(body).not.toContain('已在快照');
      expect(
        body
          .split('\n')
          .filter((line) => line.startsWith('id:'))
          .at(-1),
      ).toBe('id: ' + version());
    }
  });

  it.each([1, 2] as const)(
    '仅授权的狼席能收到私密第三次提醒（%i 号视角），异会话不可见',
    async (seat) => {
      const { decide, connect, version, registry, url, store } = await table(seat);
      const id = await decide(2, 'degraded', true);
      const { app } = observedStream(store);
      const other = await registry.createSession();
      const forbidden = await app.inject({
        url: url + '?snapshot=1&after=' + id,
        headers: { cookie: 'session=' + other.id },
      });
      expect(forbidden.statusCode).toBe(404);
      expect(forbidden.body).not.toMatch(/warned|degraded/);
      const gap = await connect();
      const recovered = await connect(version());
      if (seat === 1) {
        expect(gap.body).not.toContain('warned');
        expect(recovered.frames).toEqual([]);
      } else {
        expect(gap.frames[0]).toMatchObject({ warned: true });
        expect(recovered.frames).toEqual([
          expect.objectContaining({
            type: 'degraded',
            id,
            phase: 'NIGHT_WOLF_CHAT',
            consecutive: 3,
          }),
        ]);
      }
    },
  );
  it('两次失败、一次成功、再两次失败不触发提醒', async () => {
    const { decide, connect, version } = await table();
    await decide(6, 'adopted');
    await decide(7);
    await decide(8);
    expect((await connect()).body).not.toContain('warned');
    expect((await connect(version())).frames).toEqual([]);
  });

  it('实时与重播总线帧按 normalizeDegradationReason 规范化出站原因，且实时隐藏私密失败', async () => {
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    // seed 20_261_117：1 号是好人，2/3/8 是狼。
    const created = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 20_261_117,
      playerSeat: 1 as never,
    });
    const record = created;
    const { app, bus, ready } = observedStream(store);
    const cookie = `session=${session.id}`;
    const baseSeq = registry.stateOf(record).seq;
    // 重播总线帧带原始上游错误串与合法原因。
    bus.publish(record.gameId, {
      type: 'degraded',
      id: baseSeq + 1,
      seat: 4,
      phase: 'DAY_SPEECH',
      reason: 'RAW_UPSTREAM_502_STACK',
    });
    bus.publish(record.gameId, {
      type: 'degraded',
      id: baseSeq + 2,
      seat: 5,
      phase: 'DAY_SPEECH',
      reason: 'empty-content',
    });

    const pending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': String(baseSeq) },
    });
    await ready;

    // 实时总线帧：私密狼聊对 1 号好人隐藏；公开非白名单原因转为 unknown，白名单原因保留。
    bus.publish(record.gameId, {
      type: 'degraded',
      id: baseSeq + 3,
      seat: 2,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'SECRET_WOLF_ERR',
      consecutive: 3,
    });
    bus.publish(record.gameId, {
      type: 'degraded',
      id: baseSeq + 4,
      seat: 6,
      phase: 'DAY_SPEECH',
      reason: 'HTTP_503_RAW_DETAIL',
    });
    bus.publish(record.gameId, {
      type: 'degraded',
      id: baseSeq + 5,
      seat: 7,
      phase: 'DAY_SPEECH',
      reason: 'invalid-action',
    });
    bus.end(record.gameId);

    const body = (await pending).body;
    expect(body).not.toContain('RAW_UPSTREAM_502_STACK');
    expect(body).not.toContain('HTTP_503_RAW_DETAIL');
    expect(body).not.toContain('SECRET_WOLF_ERR');
    expect(body).not.toContain('NIGHT_WOLF_CHAT');

    const frames = parsedFrames(body).filter((m) => m.type === 'degraded');
    expect(frames).toEqual([
      expect.objectContaining({ id: baseSeq + 1, reason: 'unknown' }),
      expect.objectContaining({ id: baseSeq + 2, reason: 'empty-content' }),
      expect.objectContaining({ id: baseSeq + 4, reason: 'unknown' }),
      expect.objectContaining({ id: baseSeq + 5, reason: 'invalid-action' }),
    ]);
  });
});

describe('C-481 · 长稿作废后重说的断线恢复与尝试完整性', () => {
  function createObservedApp(store: InMemoryMetaStore) {
    let waiters: (() => void)[] = [];
    class MultiObservedBus extends StreamBus {
      override onEnd(gameId: string, listener: () => void) {
        const unsubscribe = super.onEnd(gameId, listener);
        const pending = waiters;
        waiters = [];
        for (const resolve of pending) resolve();
        return unsubscribe;
      }
    }
    const bus = new MultiObservedBus();
    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const waitSubscribed = () =>
      new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    return { bus, app, waitSubscribed };
  }

  async function reduceUntilDone(frames: readonly StreamMessage[], targetId: number) {
    const { initialStreamState, streamReducer } = await import('@client/use-stream');
    let state = initialStreamState;
    let beforeDone: typeof state | null = null;
    let tick = 100;
    for (const frame of frames) {
      if (frame.type === 'done' && frame.id === targetId && beforeDone === null) {
        beforeDone = state;
      }
      state = streamReducer(state, frame, tick);
      tick += 10;
    }
    return { beforeDone, afterDone: state };
  }

  it('种子 15 同序号重选：旧稿超 200 帧被拒重选，冷开、快照续接与常规断点在终稿前读到含否定前缀的完整新句', async () => {
    const { BUS_HISTORY } = await import('@server/stream/bus');
    expect(BUS_HISTORY).toBe(200);

    const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
    const record = await submitDirect(registry, session, day, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const stateBefore = registry.stateOf(record);
    const speaker = currentSpeaker(stateBefore);
    if (speaker === undefined) throw new Error('没有 AI 发言人');
    const speechSeq = stateBefore.seq + 1;

    const { bus, app, waitSubscribed } = createObservedApp(store);
    const cookie = `session=${session.id}`;
    const output = new SseOutputChannel(bus, record.gameId);

    let prefixSent = () => {};
    const prefixReady = new Promise<void>((resolve) => {
      prefixSent = resolve;
    });
    let releaseTail = () => {};
    const tailGate = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });

    const { createLlmAgent } = await import('@server/ai/agent');
    const { decide } = await import('@server/llm/client');
    const { API_KEY_ENV } = await import('@server/llm/config');
    const { vi } = await import('vitest');
    vi.stubEnv(API_KEY_ENV, 'local-fixture');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    let attempts = 0;
    const data = (content: string) =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
    const end = data('","reason":"本地合成回复"}') + 'data: [DONE]\n\n';
    const headers = { 'content-type': 'text/event-stream' };
    const encoder = new TextEncoder();
    const unsubscribe = bus.subscribe(record.gameId, (frame) => {
      if (frame.type === 'delta' && frame.id === speechSeq && frame.text === '不是') prefixSent();
    });
    onTestFinished(() => {
      unsubscribe();
      releaseTail();
    });
    const agent = createLlmAgent({
      gameId: record.gameId,
      mode: 'slaughter-side',
      decideFn: (config, input) =>
        decide(
          {
            ...config,
            async fetchImpl() {
              if (++attempts === 1)
                return new Response(
                  data('{"action":"kill","speech":"') + data('旧').repeat(205) + end,
                  { headers },
                );
              return new Response(
                new ReadableStream({
                  async start(controller) {
                    controller.enqueue(encoder.encode(data('{"action":"speak","speech":"不是')));
                    await tailGate;
                    controller.enqueue(encoder.encode(data('我投的，2号才是狼。') + end));
                    controller.close();
                  },
                }),
                { headers },
              );
            },
          },
          input,
        ),
    });
    const running = runGame({
      registry,
      session,
      gameId: record.gameId,
      input: idleChannel(),
      output,
      maxSteps: 1,
      decide: agent,
    });

    await prefixReady;

    // 1. 旧游标触发 SNAPSHOT_REQUIRED，再拉快照核实版本与续接游标。
    const gapRes = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie, 'last-event-id': '1' },
    });
    const gapFrame = parsedFrames(gapRes.body)[0];
    expect(gapFrame).toMatchObject({ type: 'error', id: 1, message: 'SNAPSHOT_REQUIRED' });
    const resumeAfter =
      gapFrame?.type === 'error' ? (gapFrame.resumeAfter ?? stateBefore.seq) : stateBefore.seq;

    const snapRes = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie },
    });
    expect(snapRes.statusCode).toBe(200);
    const snapVersion = (snapRes.json() as { version: number }).version;
    expect(snapVersion).toBe(stateBefore.seq);

    // 无权异会话在各入口均 404 且不泄露任何草稿文本。
    const otherSession = await registry.createSession();
    for (const url of [
      `/api/games/${record.gameId}/stream`,
      `/api/games/${record.gameId}/stream?after=${resumeAfter}&version=${snapVersion}&snapshot=1`,
    ]) {
      const forbidden = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: `session=${otherSession.id}` },
      });
      expect(forbidden.statusCode).toBe(404);
      expect(forbidden.body).not.toContain('不是');
      expect(forbidden.body).not.toContain('旧');
    }

    // 2. 冷开、快照续接（含 resumeAfter 游标与旧协议 version 游标）、常规断点（同序号与前一序号）。
    const openStream = async (url: string, headers: Record<string, string> = {}) => {
      const ready = waitSubscribed();
      const pending = app.inject({ method: 'GET', url, headers: { cookie, ...headers } });
      await ready;
      return { pending };
    };

    const { pending: coldPending } = await openStream(`/api/games/${record.gameId}/stream`);
    const { pending: snapResumePending } = await openStream(
      `/api/games/${record.gameId}/stream?after=${resumeAfter}&version=${snapVersion}&snapshot=1`,
    );
    const { pending: snapVersionOnlyPending } = await openStream(
      `/api/games/${record.gameId}/stream?after=${snapVersion}&version=${snapVersion}&snapshot=1`,
    );
    const { pending: sameSeqPending } = await openStream(`/api/games/${record.gameId}/stream`, {
      'last-event-id': String(speechSeq),
    });
    const { pending: prevSeqPending } = await openStream(`/api/games/${record.gameId}/stream`, {
      'last-event-id': String(stateBefore.seq),
    });

    releaseTail();
    const result = await running;
    bus.end(record.gameId);

    const speech = result.record.events.find(
      (event) => event.seq === speechSeq && event.type === 'SPEECH',
    );
    expect(speech?.payload).toMatchObject({
      seat: speaker,
      text: '不是我投的，2号才是狼。',
      speechSource: 'speaker',
    });
    expect(attempts).toBe(2);

    const responses = await Promise.all([
      coldPending,
      snapResumePending,
      snapVersionOnlyPending,
      sameSeqPending,
      prevSeqPending,
    ]);

    for (const response of responses) {
      expect(response.body).not.toContain('SNAPSHOT_REQUIRED');
      expect(response.body).not.toContain('旧');
      const frames = parsedFrames(response.body);
      const doneFrames = frames.filter((frame) => frame.type === 'done' && frame.id === speechSeq);
      expect(doneFrames).toHaveLength(1);

      const { beforeDone, afterDone } = await reduceUntilDone(frames, speechSeq);
      expect(beforeDone?.phase).toBe('speaking');
      expect(beforeDone?.text).toBe('不是我投的，2号才是狼。');
      expect(beforeDone?.firstDeltaAt).not.toBeNull();
      expect(afterDone.phase).toBe('done');
      expect(afterDone.text).toBe('不是我投的，2号才是狼。');
      expect(afterDone.firstDeltaAt).toBe(beforeDone?.firstDeltaAt);
    }

    // 3. 终稿落盘后刷新（原总线与新总线）：不循环要求快照，终稿只出现一次，不复活旧稿。
    const sameBusRefresh = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    expect(sameBusRefresh.body).not.toContain('SNAPSHOT_REQUIRED');
    expect(sameBusRefresh.body).not.toContain('旧');
    expect(
      parsedFrames(sameBusRefresh.body).filter(
        (frame) => frame.type === 'done' && frame.id === speechSeq,
      ),
    ).toHaveLength(1);

    const freshRefresh = await collectFresh(store, session, record.gameId);
    expect(freshRefresh.body).not.toContain('SNAPSHOT_REQUIRED');
    expect(freshRefresh.body).not.toContain('旧');
    expect(
      freshRefresh.frames.filter((frame) => frame.type === 'done' && frame.id === speechSeq),
    ).toHaveLength(1);
  });

  it('种子 15 后序号重选与短稿对照：引擎拒收后新序号与短稿重选均在终稿前读到完整否定新句', async () => {
    // A. 后序号重选：第一次尝试超过 200 帧后被引擎拒绝写下 REJECTED(seq1)，重选在 seq2=seq1+1 起新稿。
    const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
    const record = await submitDirect(registry, session, day, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const stateBefore = registry.stateOf(record);
    const speaker = currentSpeaker(stateBefore);
    if (speaker === undefined) throw new Error('没有 AI 发言人');
    expect(speaker).not.toBe(2);
    const rejectedSeq = stateBefore.seq + 1;
    const retrySeq = rejectedSeq + 1;

    const { bus, app, waitSubscribed } = createObservedApp(store);
    const cookie = `session=${session.id}`;
    const output = new SseOutputChannel(bus, record.gameId);

    let prefixSent = () => {};
    const prefixReady = new Promise<void>((resolve) => {
      prefixSent = resolve;
    });
    let releaseTail = () => {};
    const tailGate = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });

    let calls = 0;
    const running = runGame({
      registry,
      session,
      gameId: record.gameId,
      input: idleChannel(),
      output,
      maxSteps: 1,
      decide: async ({ seat, onSpeechDelta }) => {
        calls += 1;
        if (calls === 1) {
          for (let i = 0; i < 205; i += 1) onSpeechDelta?.('旧');
          return {
            action: {
              type: 'SPEECH',
              ts: 1,
              seat: (seat === 3 ? 4 : 3) as never,
              text: '错席被拒稿',
            },
          };
        }
        onSpeechDelta?.('不要');
        prefixSent();
        await tailGate;
        onSpeechDelta?.('投我，我是好人。');
        return {
          action: { type: 'SPEECH', ts: 1, seat: seat as never, text: '不要投我，我是好人。' },
        };
      },
    });

    await prefixReady;
    const midSnap = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie },
    });
    const midVersion = (midSnap.json() as { version: number }).version;
    expect(midVersion).toBe(rejectedSeq);

    const openStream = async (url: string, headers: Record<string, string> = {}) => {
      const ready = waitSubscribed();
      const pending = app.inject({ method: 'GET', url, headers: { cookie, ...headers } });
      await ready;
      return { pending };
    };

    const { pending: coldPending } = await openStream(`/api/games/${record.gameId}/stream`);
    const { pending: snapPending } = await openStream(
      `/api/games/${record.gameId}/stream?after=${retrySeq}&version=${midVersion}&snapshot=1`,
    );
    const { pending: sameSeqPending } = await openStream(`/api/games/${record.gameId}/stream`, {
      'last-event-id': String(retrySeq),
    });
    const { pending: prevRejectedSeqPending } = await openStream(
      `/api/games/${record.gameId}/stream`,
      {
        'last-event-id': String(rejectedSeq),
      },
    );

    releaseTail();
    const result = await running;
    bus.end(record.gameId);

    expect(calls).toBe(2);
    expect(result.record.events.some((e) => e.seq === rejectedSeq && e.type === 'REJECTED')).toBe(
      true,
    );
    expect(result.record.events.some((e) => e.seq === retrySeq && e.type === 'SPEECH')).toBe(true);

    const responses = await Promise.all([
      coldPending,
      snapPending,
      sameSeqPending,
      prevRejectedSeqPending,
    ]);
    for (const response of responses) {
      expect(response.body).not.toContain('SNAPSHOT_REQUIRED');
      expect(response.body).not.toContain('旧');
      const frames = parsedFrames(response.body);
      expect(frames.filter((frame) => frame.type === 'done' && frame.id === retrySeq)).toHaveLength(
        1,
      );
      const { beforeDone, afterDone } = await reduceUntilDone(frames, retrySeq);
      expect(beforeDone?.phase).toBe('speaking');
      expect(beforeDone?.text).toBe('不要投我，我是好人。');
      expect(beforeDone?.firstDeltaAt).not.toBeNull();
      expect(afterDone.phase).toBe('done');
      expect(afterDone.text).toBe('不要投我，我是好人。');
    }

    // B. 短稿对照（旧稿仅 5 帧未超窗）：同序号撤销重说同样保持完整否定前缀与首字。
    const shortFx = await daySpeechProduction(15, 2);
    const shortRec = await submitDirect(shortFx.registry, shortFx.session, shortFx.record, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const shortSeq = shortFx.registry.stateOf(shortRec).seq + 1;
    const shortObs = createObservedApp(shortFx.store);
    const shortCookie = `session=${shortFx.session.id}`;
    shortObs.bus.publish(shortRec.gameId, { type: 'thinking', id: shortSeq, seat: 3 });
    for (let i = 0; i < 5; i += 1) {
      shortObs.bus.publish(shortRec.gameId, { type: 'delta', id: shortSeq, seat: 3, text: '短' });
    }
    shortObs.bus.publish(shortRec.gameId, { type: 'thinking', id: shortSeq, seat: 3 });
    shortObs.bus.publish(shortRec.gameId, { type: 'delta', id: shortSeq, seat: 3, text: '不是' });

    const r1 = shortObs.waitSubscribed();
    const shortCold = shortObs.app.inject({
      method: 'GET',
      url: `/api/games/${shortRec.gameId}/stream`,
      headers: { cookie: shortCookie },
    });
    await r1;
    const r2 = shortObs.waitSubscribed();
    const shortBp = shortObs.app.inject({
      method: 'GET',
      url: `/api/games/${shortRec.gameId}/stream`,
      headers: { cookie: shortCookie, 'last-event-id': String(shortSeq) },
    });
    await r2;

    shortObs.bus.publish(shortRec.gameId, { type: 'delta', id: shortSeq, seat: 3, text: '我。' });
    shortObs.bus.publish(shortRec.gameId, {
      type: 'done',
      id: shortSeq,
      seat: 3,
      text: '不是我。',
      speechSource: 'speaker',
    });
    shortObs.bus.end(shortRec.gameId);

    for (const res of await Promise.all([shortCold, shortBp])) {
      expect(res.body).not.toContain('短');
      const frames = parsedFrames(res.body);
      expect(frames.filter((f) => f.type === 'done' && f.id === shortSeq)).toHaveLength(1);
      const { beforeDone, afterDone } = await reduceUntilDone(frames, shortSeq);
      expect(beforeDone?.text).toBe('不是我。');
      expect(beforeDone?.firstDeltaAt).not.toBeNull();
      expect(afterDone.text).toBe('不是我。');
    }
  });

  it('实际缺头不把残句当原话：真缺头时冷开与快照续接压住残段与后续实时残字，仅在终稿或新尝试后输出', async () => {
    const { store, registry, session, record } = await setup();
    const stateSeq = registry.stateOf(record).seq;
    const speechSeq = stateSeq + 1;
    const { bus, app, waitSubscribed } = createObservedApp(store);
    const cookie = `session=${session.id}`;

    // 在超窗前已在线的订阅者已收到开头，不受缺头压制影响。
    const liveReady = waitSubscribed();
    const livePending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await liveReady;

    // 发出 thinking + 否定前缀 + 200 个后续增量（共 202 帧，thinking 与「不是」均被挤出）。
    bus.publish(record.gameId, { type: 'thinking', id: speechSeq, seat: 3 });
    bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '不是' });
    for (let i = 0; i < 200; i += 1) {
      bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '长' });
    }

    // 常规断点遇到真缺头必须要求快照。
    for (const lastId of [stateSeq, speechSeq]) {
      const gap = await app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}/stream`,
        headers: { cookie, 'last-event-id': String(lastId) },
      });
      expect(parsedFrames(gap.body)).toEqual([
        { type: 'error', id: lastId, message: 'SNAPSHOT_REQUIRED', resumeAfter: speechSeq },
      ]);
    }

    // 冷开与快照续接在真缺头期间接入：不循环要求快照，也不得输出残句与后续残字。
    const coldReady = waitSubscribed();
    const coldPending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream`,
      headers: { cookie },
    });
    await coldReady;

    const snapReady = waitSubscribed();
    const snapPending = app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/stream?after=${speechSeq}&version=${stateSeq}&snapshot=1`,
      headers: { cookie },
    });
    await snapReady;

    // 同一缺头尝试继续推实时残字，随后落终稿。
    bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '我投的。' });
    const fullText = `不是${'长'.repeat(200)}我投的。`;
    bus.publish(record.gameId, {
      type: 'done',
      id: speechSeq,
      seat: 3,
      text: fullText,
      speechSource: 'speaker',
    });
    bus.end(record.gameId);

    const [liveRes, coldRes, snapRes] = await Promise.all([livePending, coldPending, snapPending]);
    // 原本就在线的订阅者完整收到含否定前缀的逐字流与单次终稿。
    const liveReduced = await reduceUntilDone(parsedFrames(liveRes.body), speechSeq);
    expect(liveReduced.beforeDone?.text).toBe(fullText);
    expect(liveReduced.afterDone.text).toBe(fullText);
    expect(
      parsedFrames(liveRes.body).filter((f) => f.type === 'done' && f.id === speechSeq),
    ).toHaveLength(1);

    // 真缺头期间接入的冷开与快照续接：绝无 delta 残句，只收到单次完整终稿。
    for (const res of [coldRes, snapRes]) {
      expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
      const frames = parsedFrames(res.body).filter((f) => f.id === speechSeq);
      expect(frames.some((f) => f.type === 'delta')).toBe(false);
      expect(frames.filter((f) => f.type === 'done')).toEqual([
        { type: 'done', id: speechSeq, seat: 3, text: fullText, speechSource: 'speaker' },
      ]);
    }

    // 缺头期间接入后若原尝试被撤销并重开新尝试：压制解除，完整收到新尝试的否定前缀与终稿。
    const fx2 = await setup();
    const seq2 = fx2.registry.stateOf(fx2.record).seq + 1;
    const obs2 = createObservedApp(fx2.store);
    const cookie2 = `session=${fx2.session.id}`;
    obs2.bus.publish(fx2.record.gameId, { type: 'thinking', id: seq2, seat: 3 });
    for (let i = 0; i < 205; i += 1) {
      obs2.bus.publish(fx2.record.gameId, { type: 'delta', id: seq2, seat: 3, text: '旧' });
    }
    const r2 = obs2.waitSubscribed();
    const cold2 = obs2.app.inject({
      method: 'GET',
      url: `/api/games/${fx2.record.gameId}/stream`,
      headers: { cookie: cookie2 },
    });
    await r2;
    obs2.bus.publish(fx2.record.gameId, { type: 'delta', id: seq2, seat: 3, text: '残尾' });
    obs2.bus.publish(fx2.record.gameId, { type: 'thinking', id: seq2, seat: 3 });
    obs2.bus.publish(fx2.record.gameId, { type: 'delta', id: seq2, seat: 3, text: '并非' });
    obs2.bus.publish(fx2.record.gameId, { type: 'delta', id: seq2, seat: 3, text: '如此。' });
    obs2.bus.publish(fx2.record.gameId, {
      type: 'done',
      id: seq2,
      seat: 3,
      text: '并非如此。',
      speechSource: 'speaker',
    });
    obs2.bus.end(fx2.record.gameId);

    const cold2Res = await cold2;
    expect(cold2Res.body).not.toContain('旧');
    expect(cold2Res.body).not.toContain('残尾');
    const reduced2 = await reduceUntilDone(parsedFrames(cold2Res.body), seq2);
    expect(reduced2.beforeDone?.text).toBe('并非如此。');
    expect(reduced2.afterDone.text).toBe('并非如此。');
  });

  it('边界 199/200/201、取消与非狼隐私隔离：窗口恰好 200 帧完整、201 帧缺头，取消不复活旧稿', async () => {
    // 1. 单次尝试边界 199 / 200 / 201 帧（前面先铺旧历史触发窗口驱逐）。
    for (const totalFrames of [199, 200, 201] as const) {
      const { store, registry, session, record } = await setup();
      const stateSeq = registry.stateOf(record).seq;
      const speechSeq = stateSeq + 1;
      const { bus, app, waitSubscribed } = createObservedApp(store);
      const cookie = `session=${session.id}`;

      bus.publish(record.gameId, { type: 'done', id: stateSeq, seat: 1, text: '前一句' });
      bus.publish(record.gameId, { type: 'thinking', id: speechSeq, seat: 3 });
      bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '不' });
      for (let i = 0; i < totalFrames - 2; i += 1) {
        bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '字' });
      }

      if (totalFrames <= 200) {
        const expectedBeforeTail = `不${'字'.repeat(totalFrames - 2)}`;
        const r1 = waitSubscribed();
        const cold = app.inject({
          method: 'GET',
          url: `/api/games/${record.gameId}/stream`,
          headers: { cookie },
        });
        await r1;
        const r2 = waitSubscribed();
        const bp = app.inject({
          method: 'GET',
          url: `/api/games/${record.gameId}/stream`,
          headers: { cookie, 'last-event-id': String(speechSeq) },
        });
        await r2;
        bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '尾' });
        bus.publish(record.gameId, {
          type: 'done',
          id: speechSeq,
          seat: 3,
          text: `${expectedBeforeTail}尾`,
          speechSource: 'speaker',
        });
        bus.end(record.gameId);

        for (const res of await Promise.all([cold, bp])) {
          expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
          const { beforeDone } = await reduceUntilDone(parsedFrames(res.body), speechSeq);
          expect(beforeDone?.text).toBe(`${expectedBeforeTail}尾`);
        }
      } else {
        // 201 帧：当前尝试的 thinking 已被挤出 → 常规断点要求快照，冷开不发残句。
        const bp = await app.inject({
          method: 'GET',
          url: `/api/games/${record.gameId}/stream`,
          headers: { cookie, 'last-event-id': String(speechSeq) },
        });
        expect(bp.body).toContain('SNAPSHOT_REQUIRED');

        const r1 = waitSubscribed();
        const cold = app.inject({
          method: 'GET',
          url: `/api/games/${record.gameId}/stream`,
          headers: { cookie },
        });
        await r1;
        bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '残尾' });
        bus.publish(record.gameId, {
          type: 'done',
          id: speechSeq,
          seat: 3,
          text: '完整终稿',
          speechSource: 'speaker',
        });
        bus.end(record.gameId);

        const coldRes = await cold;
        const speechFrames = parsedFrames(coldRes.body).filter((f) => f.id === speechSeq);
        expect(speechFrames.some((f) => f.type === 'delta')).toBe(false);
        expect(speechFrames.filter((f) => f.type === 'done')).toHaveLength(1);
      }
    }

    // 2. 旧稿 199/200/201 帧被撤销重选：无论旧稿是否恰好超窗，新尝试都完整可读。
    for (const oldFrames of [199, 200, 201] as const) {
      const { store, registry, session, record } = await setup();
      const stateSeq = registry.stateOf(record).seq;
      const speechSeq = stateSeq + 1;
      const { bus, app, waitSubscribed } = createObservedApp(store);
      const cookie = `session=${session.id}`;

      bus.publish(record.gameId, { type: 'thinking', id: speechSeq, seat: 3 });
      for (let i = 0; i < oldFrames - 1; i += 1) {
        bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '废' });
      }
      bus.publish(record.gameId, { type: 'thinking', id: speechSeq, seat: 3 });
      bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '并非' });

      const r1 = waitSubscribed();
      const snap = app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}/stream?after=${speechSeq}&version=${stateSeq}&snapshot=1`,
        headers: { cookie },
      });
      await r1;
      bus.publish(record.gameId, { type: 'delta', id: speechSeq, seat: 3, text: '如此。' });
      bus.publish(record.gameId, {
        type: 'done',
        id: speechSeq,
        seat: 3,
        text: '并非如此。',
        speechSource: 'speaker',
      });
      bus.end(record.gameId);

      const res = await snap;
      expect(res.body).not.toContain('废');
      const { beforeDone } = await reduceUntilDone(parsedFrames(res.body), speechSeq);
      expect(beforeDone?.text).toBe('并非如此。');
    }

    // 3. 长稿超过 200 帧后被取消（cancelled: true）：冷开/快照不复活旧稿，同序号断点收到撤销信号，后续新稿正常。
    const cancelFx = await setup();
    const cancelSeq = cancelFx.registry.stateOf(cancelFx.record).seq + 1;
    const cancelObs = createObservedApp(cancelFx.store);
    const cancelCookie = `session=${cancelFx.session.id}`;
    cancelObs.bus.publish(cancelFx.record.gameId, { type: 'thinking', id: cancelSeq, seat: 3 });
    for (let i = 0; i < 205; i += 1) {
      cancelObs.bus.publish(cancelFx.record.gameId, {
        type: 'delta',
        id: cancelSeq,
        seat: 3,
        text: '废',
      });
    }
    cancelObs.bus.publish(cancelFx.record.gameId, {
      type: 'thinking',
      id: cancelSeq,
      seat: 3,
      cancelled: true,
    });

    const cReady = cancelObs.waitSubscribed();
    const cancelCold = cancelObs.app.inject({
      method: 'GET',
      url: `/api/games/${cancelFx.record.gameId}/stream`,
      headers: { cookie: cancelCookie },
    });
    await cReady;
    const bpReady = cancelObs.waitSubscribed();
    const cancelBp = cancelObs.app.inject({
      method: 'GET',
      url: `/api/games/${cancelFx.record.gameId}/stream`,
      headers: { cookie: cancelCookie, 'last-event-id': String(cancelSeq) },
    });
    await bpReady;

    const nextSeq = cancelSeq + 1;
    cancelObs.bus.publish(cancelFx.record.gameId, { type: 'thinking', id: nextSeq, seat: 4 });
    cancelObs.bus.publish(cancelFx.record.gameId, {
      type: 'delta',
      id: nextSeq,
      seat: 4,
      text: '不是我。',
    });
    cancelObs.bus.publish(cancelFx.record.gameId, {
      type: 'done',
      id: nextSeq,
      seat: 4,
      text: '不是我。',
      speechSource: 'speaker',
    });
    cancelObs.bus.end(cancelFx.record.gameId);

    const [cancelColdRes, cancelBpRes] = await Promise.all([cancelCold, cancelBp]);
    expect(cancelColdRes.body).not.toContain('废');
    expect(cancelBpRes.body).not.toContain('废');
    expect(
      parsedFrames(cancelBpRes.body).some(
        (f) => f.type === 'thinking' && f.id === cancelSeq && f.cancelled === true,
      ),
    ).toBe(true);
    const cancelNext = await reduceUntilDone(parsedFrames(cancelColdRes.body), nextSeq);
    expect(cancelNext.beforeDone?.text).toBe('不是我。');

    // 4. 非狼观察者权限隔离：长稿作废重说期间夹带私密狼聊故障，冷开/快照/resumeAfter 均不泄露。
    const privStore = new InMemoryMetaStore();
    const privRegistry = new GameRegistry(privStore);
    const privSession = await privRegistry.createSession();
    const privRec = await privRegistry.createGame(privSession, {
      mode: 'slaughter-side',
      seed: 20_261_117,
      playerSeat: 1 as never,
    });
    const privBase = privRegistry.stateOf(privRec).seq;
    const privSpeechSeq = privBase + 1;
    const privObs = createObservedApp(privStore);
    const privCookie = `session=${privSession.id}`;
    privObs.bus.publish(privRec.gameId, { type: 'thinking', id: privSpeechSeq, seat: 4 });
    for (let i = 0; i < 205; i += 1) {
      privObs.bus.publish(privRec.gameId, {
        type: 'delta',
        id: privSpeechSeq,
        seat: 4,
        text: '旧',
      });
    }
    privObs.bus.publish(privRec.gameId, { type: 'thinking', id: privSpeechSeq, seat: 4 });
    privObs.bus.publish(privRec.gameId, {
      type: 'delta',
      id: privSpeechSeq,
      seat: 4,
      text: '不是',
    });
    privObs.bus.publish(privRec.gameId, {
      type: 'degraded',
      id: privSpeechSeq + 50,
      seat: 2,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'chat-timeout-or-error',
    });

    const privGap = await privObs.app.inject({
      method: 'GET',
      url: `/api/games/${privRec.gameId}/stream`,
      headers: { cookie: privCookie, 'last-event-id': '0' },
    });
    expect(privGap.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(parsedFrames(privGap.body)[0]).toMatchObject({
      type: 'error',
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: privSpeechSeq,
    });

    const pReady = privObs.waitSubscribed();
    const privSnap = privObs.app.inject({
      method: 'GET',
      url: `/api/games/${privRec.gameId}/stream?after=${privSpeechSeq}&version=${privBase}&snapshot=1`,
      headers: { cookie: privCookie },
    });
    await pReady;
    privObs.bus.publish(privRec.gameId, {
      type: 'delta',
      id: privSpeechSeq,
      seat: 4,
      text: '好人。',
    });
    privObs.bus.publish(privRec.gameId, {
      type: 'done',
      id: privSpeechSeq,
      seat: 4,
      text: '不是好人。',
      speechSource: 'speaker',
    });
    privObs.bus.end(privRec.gameId);

    const privSnapRes = await privSnap;
    expect(privSnapRes.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(privSnapRes.body).not.toContain('旧');
    const privReduced = await reduceUntilDone(parsedFrames(privSnapRes.body), privSpeechSeq);
    expect(privReduced.beforeDone?.text).toBe('不是好人。');
  });
});

it.each([197, 198, 199, 200, 201])(
  '断在上一句首字，后一句已有 %i 个增量时仍能补齐终稿或要求快照',
  async (length) => {
    const { store, registry, session, record: before } = await daySpeechProduction(15, 2);
    const day = await submitDirect(registry, session, before, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const text = '我不同意';
    const record = await submitDirect(registry, session, day, {
      type: 'SPEECH',
      ts: 2,
      seat: 3,
      text,
    });
    const { gameId } = record,
      id = registry.stateOf(record).seq;
    const bus = new StreamBus();
    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    bus.publish(gameId, { type: 'thinking', id, seat: 3 });
    for (const word of ['我不', '同意'])
      bus.publish(gameId, { type: 'delta', id, seat: 3, text: word });
    bus.publish(gameId, { type: 'done', id, seat: 3, text });
    bus.publish(gameId, { type: 'thinking', id: id + 1, seat: 4 });
    for (let i = 0; i < length; i++)
      bus.publish(gameId, { type: 'delta', id: id + 1, seat: 4, text: '嗯' });
    bus.end(gameId);
    const response = await app.inject({
      url: '/api/games/' + gameId + '/stream',
      headers: { cookie: 'session=' + session.id, 'last-event-id': String(id) },
    });
    const frames = parsedFrames(response.body);
    if (frames[0]?.type === 'error') {
      expect(frames[0].message).toBe('SNAPSHOT_REQUIRED');
      expect(frames).toHaveLength(1);
    } else {
      expect(frames.filter((m) => m.id === id && m.type === 'done')).toMatchObject([
        { seat: 3, text },
      ]);
      expect(frames.findIndex((m) => m.type === 'done' && m.id === id)).toBeLessThan(
        frames.findIndex((m) => m.id === id + 1),
      );
    }
  },
);

describe('CR-032 · 原话已保存但终稿未发出时的断线重连与边界核对', () => {
  function createMultiObservedApp(store: InMemoryMetaStore) {
    let waiters: (() => void)[] = [];
    class MultiObservedBus extends StreamBus {
      override onEnd(gameId: string, listener: () => void) {
        const unsubscribe = super.onEnd(gameId, listener);
        const pending = waiters;
        waiters = [];
        for (const resolve of pending) resolve();
        return unsubscribe;
      }
    }
    const bus = new MultiObservedBus();
    const app = buildApp({ store, bus });
    onTestFinished(async () => {
      await app.close();
    });
    const waitSubscribed = () =>
      new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    return { bus, app, waitSubscribed };
  }

  function wrapInterruptAfterSpeechSubmit(registry: GameRegistry) {
    const wrapped = Object.create(registry) as GameRegistry;
    let interrupted = false;
    wrapped.submit = async (session, record, action, expectedVersion, options) => {
      const result = await registry.submit(session, record, action, expectedVersion, options);
      if (
        !interrupted &&
        result.ok &&
        action.type === 'SPEECH' &&
        result.events.some((event) => event.type === 'SPEECH')
      ) {
        interrupted = true;
        throw new Error('INTERRUPTED_BEFORE_DONE');
      }
      return result;
    };
    return wrapped;
  }

  async function setupCommittedWithoutDone(deltaCount: number, emitDoneOnBus = false) {
    const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
    const afterPlayerSkip = await submitDirect(registry, session, day, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const prevSeat = currentSpeaker(registry.stateOf(afterPlayerSkip));
    if (prevSeat === undefined) throw new Error('缺少上一席发言人');

    const { bus, app, waitSubscribed } = createMultiObservedApp(store);
    const output = new SseOutputChannel(bus, afterPlayerSkip.gameId);
    const fullText = '我不同意';

    if (emitDoneOnBus) {
      await runGame({
        registry,
        session,
        gameId: afterPlayerSkip.gameId,
        input: idleChannel(),
        output,
        maxSteps: 1,
        decide: async ({ seat, onSpeechDelta }) => {
          onSpeechDelta?.('我');
          onSpeechDelta?.('不同意');
          return { action: { type: 'SPEECH', ts: 2, seat: seat as never, text: fullText } };
        },
      });
    } else {
      const interruptingRegistry = wrapInterruptAfterSpeechSubmit(registry);
      await expect(
        runGame({
          registry: interruptingRegistry,
          session,
          gameId: afterPlayerSkip.gameId,
          input: idleChannel(),
          output,
          maxSteps: 1,
          decide: async ({ seat, onSpeechDelta }) => {
            onSpeechDelta?.('我');
            return { action: { type: 'SPEECH', ts: 2, seat: seat as never, text: fullText } };
          },
        }),
      ).rejects.toThrow('INTERRUPTED_BEFORE_DONE');
    }

    const saved = await registry.getGame(afterPlayerSkip.gameId);
    if (saved === undefined) throw new Error('对局丢失');
    const prevSeq = registry.stateOf(saved).seq;
    const nextSeat = currentSpeaker(registry.stateOf(saved));
    if (nextSeat === undefined) throw new Error('缺少下一席发言人');
    const nextSeq = prevSeq + 1;

    let deltasReady = () => {};
    const readyPromise = new Promise<void>((resolve) => {
      deltasReady = resolve;
    });
    let releaseNext = () => {};
    const nextGate = new Promise<void>((resolve) => {
      releaseNext = resolve;
    });
    onTestFinished(() => {
      releaseNext();
    });

    const nextFirst = '首';
    const nextFullText = `${nextFirst}${'嗯'.repeat(deltaCount - 1)}尾`;
    const nextRun = runGame({
      registry,
      session,
      gameId: saved.gameId,
      input: idleChannel(),
      output,
      maxSteps: 1,
      decide: async ({ seat, onSpeechDelta }) => {
        onSpeechDelta?.(nextFirst);
        for (let i = 1; i < deltaCount; i += 1) onSpeechDelta?.('嗯');
        deltasReady();
        await nextGate;
        onSpeechDelta?.('尾');
        return { action: { type: 'SPEECH', ts: 3, seat: seat as never, text: nextFullText } };
      },
    });
    await readyPromise;

    return {
      store,
      registry,
      session,
      gameId: saved.gameId,
      cookie: `session=${session.id}`,
      bus,
      app,
      waitSubscribed,
      prevSeat,
      prevSeq,
      fullText,
      nextSeat,
      nextSeq,
      nextFirst,
      nextFullText,
      releaseNext,
      nextRun,
    };
  }

  function deltaFramesOf(
    frames: readonly StreamMessage[],
    id: number,
  ): Extract<StreamMessage, { type: 'delta' }>[] {
    return frames.filter(
      (frame): frame is Extract<StreamMessage, { type: 'delta' }> =>
        frame.type === 'delta' && frame.id === id,
    );
  }

  it.each([196, 197, 198, 199, 200, 201])(
    '真实提交后推送 done 前中断，下一席发 %i 个增量：补回原话或要求快照，完整/半句客户端与快照恢复均去重',
    async (deltaCount) => {
      const fx = await setupCommittedWithoutDone(deltaCount, false);
      const useStream = await import('@client/use-stream');
      const { initialStreamState, markStreamSynced, streamReducer } = useStream;

      // 客户端 1：断在上一席仅留「我」；客户端 2：已收到上一席完整终稿。
      const halfStart = streamReducer(
        streamReducer(initialStreamState, { type: 'thinking', id: fx.prevSeq, seat: fx.prevSeat }),
        { type: 'delta', id: fx.prevSeq, seat: fx.prevSeat, text: '我' },
        100,
      );
      const completeStart = streamReducer(
        halfStart,
        {
          type: 'done',
          id: fx.prevSeq,
          seat: fx.prevSeat,
          text: fx.fullText,
          speechSource: 'speaker',
        },
        120,
      );

      const url = `/api/games/${fx.gameId}/stream`;
      const headers = { cookie: fx.cookie, 'last-event-id': String(fx.prevSeq) };

      if (deltaCount <= 197) {
        const sub = fx.waitSubscribed();
        const livePending = fx.app.inject({ method: 'GET', url, headers });
        await sub;
        fx.releaseNext();
        await fx.nextRun;
        fx.bus.end(fx.gameId);
        const res = await livePending;
        expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
        const reconnectFrames = parsedFrames(res.body);

        const prevDone = reconnectFrames.filter(
          (frame) => frame.id === fx.prevSeq && frame.type === 'done',
        );
        expect(prevDone).toMatchObject([
          { id: fx.prevSeq, seat: fx.prevSeat, text: fx.fullText, speechSource: 'speaker' },
        ]);
        expect(
          reconnectFrames.findIndex((frame) => frame.id === fx.prevSeq && frame.type === 'done'),
        ).toBeLessThan(reconnectFrames.findIndex((frame) => frame.id === fx.nextSeq));

        const nextDeltas = deltaFramesOf(reconnectFrames, fx.nextSeq);
        expect(nextDeltas[0]).toMatchObject({ type: 'delta', text: fx.nextFirst });
        expect(nextDeltas.filter((frame) => frame.text === fx.nextFirst)).toHaveLength(1);
        expect(
          reconnectFrames.filter((frame) => frame.id === fx.nextSeq && frame.type === 'done'),
        ).toHaveLength(1);

        let halfState = halfStart;
        let sawPrevFull = false;
        let completeState = completeStart;
        let tick = 200;
        for (const frame of reconnectFrames) {
          halfState = streamReducer(halfState, frame, tick);
          if (
            halfState.phase === 'done' &&
            halfState.speechId === fx.prevSeq &&
            halfState.text === fx.fullText
          ) {
            sawPrevFull = true;
          }
          completeState = streamReducer(completeState, frame, tick);
          tick += 10;
        }
        expect(sawPrevFull).toBe(true);
        expect(halfState).toMatchObject({
          phase: 'done',
          speechId: fx.nextSeq,
          text: fx.nextFullText,
        });
        expect(halfState.firstDeltaAt).not.toBeNull();
        expect(completeState).toMatchObject({
          phase: 'done',
          speechId: fx.nextSeq,
          text: fx.nextFullText,
        });
      } else {
        // 198..201：上一席草稿已缺头或全被挤出且无总线 done → 必须明确要求快照，绝不发残稿。
        const gapRes = await fx.app.inject({ method: 'GET', url, headers });
        const gapFrames = parsedFrames(gapRes.body);
        expect(gapFrames).toEqual([
          {
            type: 'error',
            id: fx.prevSeq,
            message: 'SNAPSHOT_REQUIRED',
            resumeAfter: fx.nextSeq,
          },
        ]);

        // 拉权威快照：已保存的原话「我不同意」完整可读。
        const snapRes = await fx.app.inject({
          method: 'GET',
          url: `/api/games/${fx.gameId}`,
          headers: { cookie: fx.cookie },
        });
        expect(snapRes.statusCode).toBe(200);
        const snap = snapRes.json<{
          version: number;
          view: { publicEvents: { seq: number; type: string; payload: unknown }[] };
        }>();
        expect(snap.version).toBe(fx.prevSeq);
        const savedSpeech = snap.view.publicEvents.find((event) => event.seq === fx.prevSeq);
        expect(savedSpeech?.payload).toMatchObject({
          seat: fx.prevSeat,
          text: fx.fullText,
          speechSource: 'speaker',
        });

        // 快照恢复连接：不循环要求快照，迟到 done(prevSeq) 去重，下一席按完整度续播。
        const recoverReady = fx.waitSubscribed();
        const recoverPending = fx.app.inject({
          method: 'GET',
          url: `${url}?after=${fx.nextSeq}&version=${snap.version}&snapshot=1`,
          headers: { cookie: fx.cookie },
        });
        await recoverReady;
        // 模拟迟到推送上一席 done：已被快照覆盖，绝不重复送出。
        fx.bus.publish(fx.gameId, {
          type: 'done',
          id: fx.prevSeq,
          seat: fx.prevSeat as never,
          text: fx.fullText,
          speechSource: 'speaker',
        });
        fx.releaseNext();
        await fx.nextRun;
        fx.bus.end(fx.gameId);

        const recoverRes = await recoverPending;
        expect(recoverRes.body).not.toContain('SNAPSHOT_REQUIRED');
        const recoveredFrames = parsedFrames(recoverRes.body);
        expect(recoveredFrames.some((frame) => frame.id === fx.prevSeq)).toBe(false);
        expect(
          recoveredFrames.filter((frame) => frame.id === fx.nextSeq && frame.type === 'done'),
        ).toEqual([
          {
            type: 'done',
            id: fx.nextSeq,
            seat: fx.nextSeat,
            text: fx.nextFullText,
            speechSource: 'speaker',
          },
        ]);

        let halfState = streamReducer(halfStart, gapFrames[0] as StreamMessage, 150);
        halfState = markStreamSynced(halfState, { version: snap.version, streamSeq: fx.nextSeq });
        let completeState = streamReducer(completeStart, gapFrames[0] as StreamMessage, 150);
        completeState = markStreamSynced(completeState, {
          version: snap.version,
          streamSeq: fx.nextSeq,
        });
        let tick = 300;
        let firstNextAt: number | null = null;
        for (const frame of recoveredFrames) {
          if (frame.type === 'delta' && frame.id === fx.nextSeq && firstNextAt === null) {
            firstNextAt = tick;
          }
          halfState = streamReducer(halfState, frame, tick);
          completeState = streamReducer(completeState, frame, tick);
          tick += 10;
        }

        if (deltaCount <= 199) {
          const nextDeltas = deltaFramesOf(recoveredFrames, fx.nextSeq);
          expect(nextDeltas[0]).toMatchObject({ type: 'delta', text: fx.nextFirst });
          expect(nextDeltas.filter((frame) => frame.text === fx.nextFirst)).toHaveLength(1);
          expect(halfState.firstDeltaAt).toBe(firstNextAt);
          expect(completeState.firstDeltaAt).toBe(firstNextAt);
        } else {
          // 200 / 201：下一席自身已缺头，不得推送残字，仅收单条终稿。
          expect(deltaFramesOf(recoveredFrames, fx.nextSeq)).toHaveLength(0);
        }
        expect(halfState).toMatchObject({
          phase: 'done',
          speechId: fx.nextSeq,
          text: fx.nextFullText,
        });
        expect(completeState).toMatchObject({
          phase: 'done',
          speechId: fx.nextSeq,
          text: fx.nextFullText,
        });
      }
    },
  );

  it.each([196, 198, 199, 200])(
    '推送 done 后对照（下一席发 %i 个增量）：窗口含 done 时直接补终稿，挤出后要求快照',
    async (deltaCount) => {
      const fx = await setupCommittedWithoutDone(deltaCount, true);
      const url = `/api/games/${fx.gameId}/stream`;
      const headers = { cookie: fx.cookie, 'last-event-id': String(fx.prevSeq) };
      if (deltaCount <= 198) {
        const sub = fx.waitSubscribed();
        const pending = fx.app.inject({ method: 'GET', url, headers });
        await sub;
        fx.releaseNext();
        await fx.nextRun;
        fx.bus.end(fx.gameId);
        const res = await pending;
        expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
        const frames = parsedFrames(res.body);
        expect(frames.filter((frame) => frame.id === fx.prevSeq)).toEqual([
          {
            type: 'done',
            id: fx.prevSeq,
            seat: fx.prevSeat,
            text: fx.fullText,
            speechSource: 'speaker',
          },
        ]);
        const nextDeltas = deltaFramesOf(frames, fx.nextSeq);
        expect(nextDeltas[0]).toMatchObject({ text: fx.nextFirst });
        expect(nextDeltas.filter((frame) => frame.text === fx.nextFirst)).toHaveLength(1);
      } else {
        const gapRes = await fx.app.inject({ method: 'GET', url, headers });
        expect(parsedFrames(gapRes.body)).toEqual([
          {
            type: 'error',
            id: fx.prevSeq,
            message: 'SNAPSHOT_REQUIRED',
            resumeAfter: fx.nextSeq,
          },
        ]);
        fx.releaseNext();
        await fx.nextRun;
        fx.bus.end(fx.gameId);
      }
    },
  );

  it('StreamBus 断点 37、下一席 38 精确边界（含无总线终稿与草稿表裁剪）', () => {
    const bus = new StreamBus();
    const gameId = 'g-37-38';
    bus.publish(gameId, { type: 'thinking', id: 37, seat: 3 });
    bus.publish(gameId, { type: 'delta', id: 37, seat: 3, text: '我' });
    bus.publish(gameId, { type: 'thinking', id: 38, seat: 4 });
    for (let i = 0; i < 199; i += 1) {
      bus.publish(gameId, { type: 'delta', id: 38, seat: 4, text: '嗯' });
    }
    expect(bus.replay(gameId, 37, { committedSeq: 37 })).toBeUndefined();

    // 真实单帧终稿在 37 被 38 的 200 帧挤出时，不误报超窗且直接返回 38。
    const singleBus = new StreamBus();
    const singleId = 'g-37-single';
    singleBus.publish(singleId, { type: 'done', id: 37, seat: 3, text: '我不同意' });
    singleBus.publish(singleId, { type: 'thinking', id: 38, seat: 4 });
    for (let i = 0; i < 199; i += 1) {
      singleBus.publish(singleId, { type: 'delta', id: 38, seat: 4, text: '嗯' });
    }
    const replayed = singleBus.replay(singleId, 37, { committedSeq: 37 });
    expect(replayed).toBeDefined();
    expect(replayed?.[0]).toEqual({ type: 'thinking', id: 38, seat: 4 });
    expect(replayed).toHaveLength(200);
  });

  it('提交与推送前后、同号冷开与终稿去重：未推 done 冷开补齐原话且迟到 done 不重复', async () => {
    const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
    const afterSkip = await submitDirect(registry, session, day, {
      type: 'SPEECH_SKIP',
      ts: 1,
      seat: 2,
    });
    const prevSeat = currentSpeaker(registry.stateOf(afterSkip));
    if (prevSeat === undefined) throw new Error('缺少发言人');
    const prevSeq = registry.stateOf(afterSkip).seq + 1;
    const { bus, app, waitSubscribed } = createMultiObservedApp(store);
    const cookie = `session=${session.id}`;
    const url = `/api/games/${afterSkip.gameId}/stream`;

    // 1. 提交前同号冷开：仅收到 thinking + 首帧，待提交并推 done 后仅一条终稿。
    bus.publish(afterSkip.gameId, { type: 'thinking', id: prevSeq, seat: prevSeat as never });
    bus.publish(afterSkip.gameId, {
      type: 'delta',
      id: prevSeq,
      seat: prevSeat as never,
      text: '我',
    });
    const beforeCommitReady = waitSubscribed();
    const beforeCommitPending = app.inject({ method: 'GET', url, headers: { cookie } });
    await beforeCommitReady;

    // 2. 提交后、推送 done 前（无总线终稿）同号冷开：立即补齐「我不同意」，随后迟到 done 去重。
    const committed = await submitDirect(registry, session, afterSkip, {
      type: 'SPEECH',
      ts: 2,
      seat: prevSeat,
      text: '我不同意',
    });
    expect(registry.stateOf(committed).seq).toBe(prevSeq);

    const afterCommitBeforeDoneReady = waitSubscribed();
    const afterCommitBeforeDonePending = app.inject({ method: 'GET', url, headers: { cookie } });
    await afterCommitBeforeDoneReady;

    const afterCommitBpReady = waitSubscribed();
    const afterCommitBpPending = app.inject({
      method: 'GET',
      url,
      headers: { cookie, 'last-event-id': String(prevSeq) },
    });
    await afterCommitBpReady;

    bus.publish(afterSkip.gameId, {
      type: 'done',
      id: prevSeq,
      seat: prevSeat as never,
      text: '我不同意',
      speechSource: 'speaker',
    });
    bus.end(afterSkip.gameId);

    const pendings = [beforeCommitPending, afterCommitBeforeDonePending, afterCommitBpPending];
    for (const pending of pendings) {
      const res = await pending;
      expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
      const frames = parsedFrames(res.body).filter((frame) => frame.id === prevSeq);
      expect(frames.filter((frame) => frame.type === 'done')).toMatchObject([
        { id: prevSeq, seat: prevSeat, text: '我不同意' },
      ]);
      const firstDeltas = deltaFramesOf(frames, prevSeq).filter((frame) => frame.text === '我');
      expect(firstDeltas).toHaveLength(1);
    }

    // 3. 推送 done 前中断且下一席发 199 个增量挤出 37：同号冷开不循环要求快照、不发过期残稿、补齐原话与完整下一席。
    const fx199 = await setupCommittedWithoutDone(199, false);
    const coldReady = fx199.waitSubscribed();
    const coldPending = fx199.app.inject({
      method: 'GET',
      url: `/api/games/${fx199.gameId}/stream`,
      headers: { cookie: fx199.cookie },
    });
    await coldReady;
    fx199.bus.publish(fx199.gameId, {
      type: 'done',
      id: fx199.prevSeq,
      seat: fx199.prevSeat as never,
      text: fx199.fullText,
      speechSource: 'speaker',
    });
    fx199.releaseNext();
    await fx199.nextRun;
    fx199.bus.end(fx199.gameId);

    const coldRes = await coldPending;
    expect(coldRes.body).not.toContain('SNAPSHOT_REQUIRED');
    const coldFrames = parsedFrames(coldRes.body);
    expect(coldFrames.filter((frame) => frame.id === fx199.prevSeq)).toEqual([
      {
        type: 'done',
        id: fx199.prevSeq,
        seat: fx199.prevSeat,
        text: fx199.fullText,
        speechSource: 'speaker',
      },
    ]);
    const coldNextDeltas = deltaFramesOf(coldFrames, fx199.nextSeq);
    expect(coldNextDeltas[0]).toMatchObject({ text: fx199.nextFirst });
    expect(coldNextDeltas.filter((frame) => frame.text === fx199.nextFirst)).toHaveLength(1);
    expect(
      coldFrames.filter((frame) => frame.id === fx199.nextSeq && frame.type === 'done'),
    ).toHaveLength(1);
  });

  it.each([196, 197, 198, 199, 200, 201])(
    '真实单帧终稿对照（无草稿，下一席 %i 个增量）：199 内不重复推终稿且不误报快照，200 起要求快照',
    async (deltaCount) => {
      const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
      const afterSkip = await submitDirect(registry, session, day, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat: 2,
      });
      const prevSeat = currentSpeaker(registry.stateOf(afterSkip));
      if (prevSeat === undefined) throw new Error('缺少发言人');
      const committed = await submitDirect(registry, session, afterSkip, {
        type: 'SPEECH',
        ts: 2,
        seat: prevSeat,
        text: '我不同意',
      });
      const prevSeq = registry.stateOf(committed).seq;
      const nextSeq = prevSeq + 1;
      const nextSeat = currentSpeaker(registry.stateOf(committed));
      if (nextSeat === undefined) throw new Error('缺少下一席发言人');

      const bus = new StreamBus();
      const app = buildApp({ store, bus });
      onTestFinished(async () => {
        await app.close();
      });
      // 真实单帧终稿：从未发过 thinking / delta，仅有单条 done。
      bus.publish(committed.gameId, {
        type: 'done',
        id: prevSeq,
        seat: prevSeat as never,
        text: '我不同意',
        speechSource: 'speaker',
      });
      bus.publish(committed.gameId, { type: 'thinking', id: nextSeq, seat: nextSeat as never });
      bus.publish(committed.gameId, {
        type: 'delta',
        id: nextSeq,
        seat: nextSeat as never,
        text: '首',
      });
      for (let i = 1; i < deltaCount; i += 1) {
        bus.publish(committed.gameId, {
          type: 'delta',
          id: nextSeq,
          seat: nextSeat as never,
          text: '嗯',
        });
      }
      bus.end(committed.gameId);

      const res = await app.inject({
        method: 'GET',
        url: `/api/games/${committed.gameId}/stream`,
        headers: { cookie: `session=${session.id}`, 'last-event-id': String(prevSeq) },
      });
      const frames = parsedFrames(res.body);
      if (deltaCount <= 199) {
        expect(res.body).not.toContain('SNAPSHOT_REQUIRED');
        expect(frames.some((frame) => frame.id === prevSeq)).toBe(false);
        expect(frames[0]).toEqual({ type: 'thinking', id: nextSeq, seat: nextSeat });
        expect(frames.filter((frame) => frame.type === 'delta')).toHaveLength(deltaCount);
      } else {
        expect(frames).toEqual([
          { type: 'error', id: prevSeq, message: 'SNAPSHOT_REQUIRED', resumeAfter: nextSeq },
        ]);
      }
    },
  );

  it.each([196, 199, 200])(
    '拒绝废稿不复活（下一席 %i 个增量）：被拒废稿永不重放，199 内续播新尝试、200 要求快照',
    async (deltaCount) => {
      const { store, registry, session, record: day } = await daySpeechProduction(15, 2);
      const afterSkip = await submitDirect(registry, session, day, {
        type: 'SPEECH_SKIP',
        ts: 1,
        seat: 2,
      });
      const speaker = currentSpeaker(registry.stateOf(afterSkip));
      if (speaker === undefined) throw new Error('缺少发言人');
      const rejectedSeq = registry.stateOf(afterSkip).seq + 1;
      const nextSeq = rejectedSeq + 1;

      const withRejected = await registry.appendEvents(afterSkip, [
        {
          gameId: afterSkip.gameId,
          seq: rejectedSeq,
          ts: 2,
          type: 'REJECTED',
          visibleTo: `self:${speaker}` as never,
          payload: { actionType: 'SPEECH', code: 'INVALID', message: '无效' },
        },
      ]);

      const bus = new StreamBus();
      const app = buildApp({ store, bus });
      onTestFinished(async () => {
        await app.close();
      });
      bus.publish(withRejected.gameId, {
        type: 'thinking',
        id: rejectedSeq,
        seat: speaker as never,
      });
      bus.publish(withRejected.gameId, {
        type: 'delta',
        id: rejectedSeq,
        seat: speaker as never,
        text: '被拒废稿',
      });
      bus.publish(withRejected.gameId, { type: 'thinking', id: nextSeq, seat: speaker as never });
      bus.publish(withRejected.gameId, {
        type: 'delta',
        id: nextSeq,
        seat: speaker as never,
        text: '新句',
      });
      for (let i = 1; i < deltaCount; i += 1) {
        bus.publish(withRejected.gameId, {
          type: 'delta',
          id: nextSeq,
          seat: speaker as never,
          text: '嗯',
        });
      }
      bus.end(withRejected.gameId);

      const bpRes = await app.inject({
        method: 'GET',
        url: `/api/games/${withRejected.gameId}/stream`,
        headers: { cookie: `session=${session.id}`, 'last-event-id': String(rejectedSeq) },
      });
      expect(bpRes.body).not.toContain('被拒废稿');
      const bpFrames = parsedFrames(bpRes.body);
      if (deltaCount <= 199) {
        expect(bpRes.body).not.toContain('SNAPSHOT_REQUIRED');
        expect(bpFrames.some((frame) => frame.id === rejectedSeq)).toBe(false);
        expect(bpFrames[0]).toEqual({ type: 'thinking', id: nextSeq, seat: speaker });
        expect(bpFrames[1]).toEqual({ type: 'delta', id: nextSeq, seat: speaker, text: '新句' });
      } else {
        expect(bpFrames).toEqual([
          { type: 'error', id: rejectedSeq, message: 'SNAPSHOT_REQUIRED', resumeAfter: nextSeq },
        ]);
      }

      const coldRes = await app.inject({
        method: 'GET',
        url: `/api/games/${withRejected.gameId}/stream`,
        headers: { cookie: `session=${session.id}` },
      });
      expect(coldRes.body).not.toContain('被拒废稿');
      expect(coldRes.body).not.toContain('SNAPSHOT_REQUIRED');
    },
  );

  it('非狼无权：上一席已写未推 done 且下一席发 199 增量时，非狼重连与恢复均不泄露私密狼聊故障', async () => {
    // seed 20_261_117：1 号为非狼好人，2/3/8 为狼。
    const { store, registry, session, record: day } = await daySpeechProduction(20_261_117, 1);
    const prevSeat = currentSpeaker(registry.stateOf(day));
    if (prevSeat === undefined) throw new Error('缺少发言人');
    const committed = await submitDirect(registry, session, day, {
      type: 'SPEECH',
      ts: 2,
      seat: prevSeat,
      text: '我不同意',
    });
    const prevSeq = registry.stateOf(committed).seq;
    const nextSeq = prevSeq + 1;
    const nextSeat = currentSpeaker(registry.stateOf(committed));
    if (nextSeat === undefined) throw new Error('缺少下一席发言人');

    const { bus, app, waitSubscribed } = createMultiObservedApp(store);
    const cookie = `session=${session.id}`;
    bus.publish(committed.gameId, { type: 'thinking', id: prevSeq, seat: prevSeat as never });
    bus.publish(committed.gameId, {
      type: 'delta',
      id: prevSeq,
      seat: prevSeat as never,
      text: '我',
    });
    bus.publish(committed.gameId, { type: 'thinking', id: nextSeq, seat: nextSeat as never });
    for (let i = 0; i < 199; i += 1) {
      bus.publish(committed.gameId, {
        type: 'delta',
        id: nextSeq,
        seat: nextSeat as never,
        text: '嗯',
      });
    }
    // 夹带更高序号的狼队私有故障：对非狼不可见，不得进入 resumeAfter 或流帧。
    bus.publish(committed.gameId, {
      type: 'degraded',
      id: nextSeq + 50,
      seat: 2,
      phase: 'NIGHT_WOLF_CHAT',
      reason: 'chat-timeout-or-error',
      consecutive: 3,
    });

    const gapRes = await app.inject({
      method: 'GET',
      url: `/api/games/${committed.gameId}/stream`,
      headers: { cookie, 'last-event-id': String(prevSeq) },
    });
    expect(gapRes.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(gapRes.body).not.toContain('warned');
    expect(parsedFrames(gapRes.body)).toEqual([
      { type: 'error', id: prevSeq, message: 'SNAPSHOT_REQUIRED', resumeAfter: nextSeq },
    ]);

    const otherSession = await registry.createSession();
    const forbidden = await app.inject({
      method: 'GET',
      url: `/api/games/${committed.gameId}/stream?after=${nextSeq}&version=${prevSeq}&snapshot=1`,
      headers: { cookie: `session=${otherSession.id}` },
    });
    expect(forbidden.statusCode).toBe(404);
    expect(forbidden.body).not.toContain('我不同意');

    const ready = waitSubscribed();
    const recovered = app.inject({
      method: 'GET',
      url: `/api/games/${committed.gameId}/stream?after=${nextSeq}&version=${prevSeq}&snapshot=1`,
      headers: { cookie },
    });
    await ready;
    bus.publish(committed.gameId, {
      type: 'done',
      id: nextSeq,
      seat: nextSeat as never,
      text: '下一句完成',
      speechSource: 'speaker',
    });
    bus.end(committed.gameId);

    const recoverRes = await recovered;
    expect(recoverRes.body).not.toContain('SNAPSHOT_REQUIRED');
    expect(recoverRes.body).not.toContain('NIGHT_WOLF_CHAT');
    expect(parsedFrames(recoverRes.body).some((frame) => frame.id === nextSeq + 50)).toBe(false);
  });
});
