import { describe, expect, it } from 'vitest';

import { SPEECH_MAX_CHARS, charCount, isWithinLimit, normalizeInput } from '@server/speech';
import { buildApp } from '@server/app';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';

import { advanceToDaySpeech } from '../helpers/day';

/**
 * RFC-011 §5 AC-5 / 7：字数与弃权。前端限制与后端校验共用同一组纯函数（SEC-4）。
 */

describe('AC-5 · Unicode 计数', () => {
  it('中文按字算，emoji 算一个', () => {
    expect(charCount('狼人杀')).toBe(3);
    expect(charCount('😀😀')).toBe(2);
  });

  it('刚好 300 可以，301 不行', () => {
    expect(isWithinLimit('字'.repeat(SPEECH_MAX_CHARS))).toBe(true);
    expect(isWithinLimit('字'.repeat(SPEECH_MAX_CHARS + 1))).toBe(false);
  });
});

describe('AC-7 · 弃权', () => {
  it('纯空白算弃权', () => {
    expect(normalizeInput({ text: ' \n\t ', timedOut: false }).kind).toBe('skip');
  });

  it('有内容的超时不算弃权', () => {
    expect(normalizeInput({ text: '我还没说完', timedOut: true }).kind).toBe('timeout');
  });
});

describe('AC-5 / AC-6 的后端保障', () => {
  it('后端拒绝超过 300 字的发言（不是只在提示词里截断）', async () => {
    const { buildApp } = await import('@server/app');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const app = buildApp({ store: new InMemoryMetaStore() });
    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side' },
    });
    const raw = created.headers['set-cookie'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    const cookie = String(header).split(';')[0] ?? '';
    const { gameId } = created.json<{ gameId: string }>();

    const res = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/actions`,
      headers: { cookie },
      payload: {
        action: { type: 'SPEECH', ts: 1, seat: 1, text: '字'.repeat(301) },
        expectedVersion: 1,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(expect.objectContaining({ error: 'VALIDATION_FAILED' }));
  });

  it('超时提交已输入的草稿', async () => {
    const { HttpInputChannel } = await import('@server/channels/http');
    const channel = new HttpInputChannel({ timeoutMs: 20 });
    const pending = channel.read({ seat: 1 as never, timeoutMs: 20, kind: 'speech' });

    channel.setDraft('我说到一半');
    expect(await pending).toEqual({ kind: 'timeout', text: '我说到一半' });
  });
});

async function daySpeechApp(playerSeat: 1 | 2 = 1) {
  const store = new InMemoryMetaStore();
  const app = buildApp({ store });
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const created = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 15,
    playerSeat,
  });
  const reached = await advanceToDaySpeech(registry, session, created);
  // 辅助函数用 ts=1 驱动事件；这里把整局时间戳平移到「刚刚」，让 phaseTimer 有新鲜起点。
  const now = Date.now();
  const record = { ...reached, events: reached.events.map((event) => ({ ...event, ts: now })) };
  await store.set(`game:${record.gameId}`, record);
  expect(registry.stateOf(record).phase).toBe('DAY_SPEECH');
  return { app, store, registry, session, record };
}

async function readTimer(
  app: ReturnType<typeof buildApp>,
  session: { id: string },
  gameId: string,
) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/games/${gameId}/timer`,
    headers: { cookie: `session=${session.id}` },
  });
  expect(res.statusCode).toBe(200);
  return res.json<{
    phase: string;
    startedAt: number | null;
    remainingSeconds: number;
    totalSeconds: number | null;
  }>();
}

describe('C-278 · /timer 与 phaseTimer / RUL-17 同一口径', () => {
  it('刚进入 DAY_SPEECH：/timer 与主视图都按 120 秒（不是旧 60 秒）', async () => {
    const { app, session, record } = await daySpeechApp(1);
    const body = await readTimer(app, session, record.gameId);
    expect(body.phase).toBe('DAY_SPEECH');
    expect(body.totalSeconds).toBe(120);
    expect(body.remainingSeconds).toBeGreaterThan(110);
    expect(body.remainingSeconds).toBeLessThanOrEqual(120);
    expect(body.startedAt).toBeGreaterThan(0);

    const view = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(view.statusCode).toBe(200);
    const timer = view.json<{
      timer: { phase: string; totalSeconds: number; remainingSeconds: number };
    }>().timer;
    expect(timer.phase).toBe('DAY_SPEECH');
    expect(timer.totalSeconds).toBe(120);
    expect(Math.abs(timer.remainingSeconds - body.remainingSeconds)).toBeLessThanOrEqual(1);
  });

  it('DAY_PK_SPEECH 也走 phaseTimer（120 秒），不再漏在旧快路径之外', async () => {
    const { app, store, session, record } = await daySpeechApp(1);
    const last = record.events[record.events.length - 1];
    if (last === undefined) throw new Error('没有事件');
    await store.set(`game:${record.gameId}`, {
      ...record,
      events: [
        ...record.events,
        {
          gameId: record.gameId,
          seq: last.seq + 1,
          ts: Date.now(),
          type: 'PHASE_CHANGED',
          visibleTo: 'public',
          payload: { from: 'DAY_SPEECH', to: 'DAY_PK_SPEECH' },
        } as never,
      ],
    });

    const body = await readTimer(app, session, record.gameId);
    expect(body.phase).toBe('DAY_PK_SPEECH');
    expect(body.totalSeconds).toBe(120);
    expect(body.remainingSeconds).toBeGreaterThan(110);
  });

  it('旧起点会归零、两次读取会递减；SPEECH_SKIPPED 开新一轮（不是常量）', async () => {
    const { app, store, session, record } = await daySpeechApp(1);
    const eventsAt = (ts: number) =>
      record.events.map((event) =>
        event.type === 'PHASE_CHANGED' && (event.payload as { to?: string }).to === 'DAY_SPEECH'
          ? { ...event, ts }
          : event,
      );

    await store.set(`game:${record.gameId}`, { ...record, events: eventsAt(Date.now() - 120_000) });
    expect((await readTimer(app, session, record.gameId)).remainingSeconds).toBe(0);

    await store.set(`game:${record.gameId}`, { ...record, events: eventsAt(Date.now()) });
    const first = (await readTimer(app, session, record.gameId)).remainingSeconds;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const second = (await readTimer(app, session, record.gameId)).remainingSeconds;
    expect(second).toBeLessThan(first);
    expect(second).toBeGreaterThanOrEqual(0);

    // 跳过也结束这一位，下一位重新拿满 120 秒（旧起点 100 秒前）。
    const old = eventsAt(Date.now() - 100_000);
    const last = old[old.length - 1];
    if (last === undefined) throw new Error('没有事件');
    await store.set(`game:${record.gameId}`, {
      ...record,
      events: [
        ...old,
        {
          gameId: record.gameId,
          seq: last.seq + 1,
          ts: Date.now(),
          type: 'SPEECH_SKIPPED',
          visibleTo: 'public',
          payload: { seat: 2 },
        } as never,
      ],
    });
    const skipped = await readTimer(app, session, record.gameId);
    expect(skipped.totalSeconds).toBe(120);
    expect(skipped.remainingSeconds).toBeGreaterThan(110);
  });

  it('已释放（无事件）→ 410', async () => {
    const { app, store, session, record } = await daySpeechApp(1);
    await store.set(`game:${record.gameId}`, { ...record, events: [] });
    const res = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/timer`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(res.statusCode).toBe(410);
  });
});

describe('C-120 · 草稿全链路：POST /input → 通道 → 超时提交', () => {
  it('草稿经路由写入通道，超时后以 timeout 交回', async () => {
    const { buildApp } = await import('@server/app');
    const { ChannelRegistry } = await import('@server/channels/session');
    const { StreamBus } = await import('@server/stream/bus');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const bus = new StreamBus();
    const channels = new ChannelRegistry(bus);
    const app = buildApp({ store: new InMemoryMetaStore(), bus, channels });

    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side' },
    });
    const raw = created.headers['set-cookie'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    const cookie = String(header).split(';')[0] ?? '';
    const { gameId } = created.json<{ gameId: string }>();

    // 先挂起（新一轮会清空旧草稿），再在等待期间同步草稿——这才真实链路。
    const pending = channels
      .forGame(gameId)
      .input.read({ seat: 1 as never, timeoutMs: 60, kind: 'speech' });

    await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/input`,
      headers: { cookie },
      payload: { text: '我怀疑 2 号。' },
    });

    expect(await pending).toEqual({ kind: 'timeout', text: '我怀疑 2 号。' });
  });
});
