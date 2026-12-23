import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Action } from '@shared/actions';
import { turnKey } from '@server/channels/turn';
import { votingGame } from '../fixtures/day-vote';

type Phase = 'NIGHT_WOLF_CHAT' | 'NIGHT_WOLVES' | 'NIGHT_WOLF_RUNOFF';
const duration = 20_000;
const chat: Action = { type: 'WOLF_CHAT', seat: 1, text: '改刀', ts: 1 };
const ready: Action = { type: 'WOLF_READY', seat: 1, ts: 1 };
const change: Action = { type: 'WOLF_VOTE', seat: 1, target: 3, confirmed: false, ts: 1 };
const confirm: Action = { type: 'WOLF_VOTE_CONFIRM', seat: 1, ts: 1 };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** 刻意停在旧阶段，模拟时间已到而自动结算还没有写入的瞬间。 */
async function table(phase: Phase, limit = duration) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(limit));
  vi.stubEnv('HOWL_WOLF_VOTE_MS', String(limit));
  const { app, host, api, state, gameId, channels } = await votingGame(1, 'NIGHT_WOLF_CHAT');
  const { registry, session } = host;
  const gate = channels.turnFor(gameId);
  async function play(action: Action) {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('缺少测试对局');
    const result = await registry.submit(session, record, action, (await state()).seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
  }
  if (phase !== 'NIGHT_WOLF_CHAT') {
    for (const seat of [1, 7, 8] as const) await play({ type: 'WOLF_READY', seat, ts: Date.now() });
    await play({ type: 'WOLF_VOTE', seat: 1, target: 2, confirmed: false, ts: Date.now() });
    if (phase === 'NIGHT_WOLF_RUNOFF') {
      await play({ type: 'WOLF_VOTE', seat: 7, target: 3, confirmed: true, ts: Date.now() });
      await play({ type: 'WOLF_VOTE', seat: 8, target: 4, confirmed: true, ts: Date.now() });
      await play(confirm);
    }
  }
  const current = await state();
  expect(current.phase).toBe(phase);
  const key = turnKey(phase, current.day, 1);
  async function start() {
    gate.report(key, 'ready');
    return gate.waitForReady(key);
  }
  const submit = (action: Action, expectedVersion = current.seq) =>
    app.inject({
      method: 'POST',
      url: '/api/games/' + gameId + '/actions',
      headers: { cookie: 'session=' + session.id },
      payload: { action, expectedVersion },
    });
  return {
    app,
    state,
    submit,
    gate,
    key,
    start,
    play,
    record: () => registry.getGame(gameId),
    timer: async () => (await api.game(gameId)).timer,
    notify: vi.spyOn(channels, 'submit'),
  };
}

const cases: [Phase, string, Action][] = [
  ['NIGHT_WOLF_CHAT', '发言', chat],
  ['NIGHT_WOLF_CHAT', '准备', ready],
];
for (const phase of ['NIGHT_WOLVES', 'NIGHT_WOLF_RUNOFF'] as const) {
  cases.push(
    [phase, '改选', change],
    [phase, '改选并确认', { ...change, confirmed: true }],
    [phase, '确认已有意向', confirm],
  );
}

describe('C-425 · 狼队动作以服务端收到时的本轮时限为准', () => {
  it.each(cases)('%s %s 在最后一毫秒可用', async (phase, _label, action) => {
    const t = await table(phase);
    try {
      const start = await t.start();
      vi.setSystemTime(start + duration - 1);
      expect((await t.timer())?.remainingSeconds).toBe(1);
      const before = (await t.state()).seq;
      const res = await t.submit({ ...action, ts: start + duration + 5000 });
      expect(res.statusCode, res.body).toBe(200);
      expect((await t.state()).seq).toBeGreaterThan(before);
      expect((await t.record())?.events.at(-1)?.type).not.toBe('REJECTED');
    } finally {
      await t.app.close();
    }
  });

  it.each(cases)('%s %s 恰好到期和过期都不写入、不唤醒', async (phase, _label, action) => {
    const t = await table(phase);
    try {
      const start = await t.start();
      const before = await t.record();
      for (const late of [0, 1000]) {
        vi.setSystemTime(start + duration + late);
        expect((await t.timer())?.remainingSeconds).toBe(0);
        const res = await t.submit({ ...action, ts: start + 1 });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({
          error: 'VALIDATION_FAILED',
          message: expect.stringContaining('结算'),
        });
        expect(await t.record()).toEqual(before);
        expect(t.notify).not.toHaveBeenCalled();
      }
      if (phase !== 'NIGHT_WOLF_CHAT') {
        // 自动结算仍走编排层的内部提交，不经真人路由。
        await t.play(confirm);
        expect((await t.state()).wolfVotes).toContainEqual({ seat: 1, target: 2, confirmed: true });
      }
    } finally {
      await t.app.close();
    }
  });

  it('首投的起点不能让尚未放行的平票重投过期', async () => {
    const t = await table('NIGHT_WOLF_RUNOFF');
    try {
      const old = turnKey('NIGHT_WOLVES', 1, 1);
      t.gate.report(old, 'ready');
      vi.setSystemTime((await t.gate.waitForReady(old)) + duration + 1);
      expect((await t.timer())?.remainingSeconds).toBe(20);
      expect((await t.submit(change)).statusCode).toBe(200);
    } finally {
      await t.app.close();
    }
  });

  it('暂停时间不扣除，非整秒时限显示和提交在同一毫秒到期', async () => {
    const t = await table('NIGHT_WOLVES', 1250);
    try {
      const start = await t.start();
      vi.setSystemTime(start + 250);
      t.gate.report(t.key, 'blocked');
      vi.setSystemTime(start + 5250);
      t.gate.report(t.key, 'ready');
      vi.setSystemTime(start + 6249);
      expect((await t.timer())?.remainingSeconds).toBe(1);
      expect((await t.submit(change)).statusCode).toBe(200);
      vi.setSystemTime(start + 6250);
      expect((await t.timer())?.remainingSeconds).toBe(0);
      expect((await t.submit(confirm, (await t.state()).seq)).statusCode).toBe(400);
    } finally {
      await t.app.close();
    }
  });

  it('归零后仍先校验席位、重复提交与版本冲突', async () => {
    const t = await table('NIGHT_WOLF_CHAT');
    try {
      const start = await t.start();
      expect((await t.submit(chat)).statusCode).toBe(200);
      vi.setSystemTime(start + duration);
      expect((await t.submit({ ...ready, seat: 7 })).statusCode).toBe(403);
      expect((await t.submit(chat)).json()).toMatchObject({ error: 'ALREADY_APPLIED' });
      expect((await t.submit(ready)).json()).toMatchObject({ error: 'VERSION_MISMATCH' });
    } finally {
      await t.app.close();
    }
  });
});
