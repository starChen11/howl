import { afterEach, expect, it, vi } from 'vitest';
import { step } from '@engine/step';
import { turnKey } from '@server/channels/turn';
import { project } from '@server/project';
import { votingGame } from '../fixtures/day-vote';
import { nightQueryTable } from '../fixtures/night-query';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  [1, 'NIGHT_SEER', 'check', 'HOWL_SEER_MS'],
  [4, 'NIGHT_WITCH', 'witch', 'HOWL_WITCH_MS'],
  [5, 'NIGHT_HUNTER_SHOOT', 'shoot', 'HOWL_HUNTER_SHOOT_MS'],
] as const)(
  'C-440/441 · %i 号本人保留 %s 的操作、可选范围与原倒计时',
  async (seat, phase, pending, env) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv(env, '37000');
    const { advance, get, read, channels, gameId } = await nightQueryTable(seat, 5);
    const state = await advance(phase);
    const gate = channels.turnFor(gameId);
    const key = turnKey(phase, state.day, seat);
    gate.report(key, 'ready');
    const startedAt = await gate.waitForReady(key);
    vi.setSystemTime(startedAt + 5000);
    const timer = { phase, startedAt, totalSeconds: 37, remainingSeconds: 32 };
    const standalone = await get('/timer');
    expect(standalone.statusCode).toBe(200);
    expect(standalone.json()).toEqual(timer);
    for (const hint of [undefined, pending, 'vote']) {
      const main = await read(hint);
      expect(main.timer).toEqual(timer);
      expect(main.view.pending).toBe(pending);
      expect(main.view.knowledge.knownKillTarget).toBe(seat === 4 ? 5 : null);
      expect(main.view.knowledge.canShoot).toBe(seat === 5);
      expect(main.view.self.alive).toBe(seat !== 5);
      expect(main.view.legalTargets).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].filter((s) => s !== seat));
    }
    // 尚有开枪权的出局者也必须先交出决定，不能提前按身份选人。
    expect((await get('/truth')).statusCode).toBe(403);
  },
);

it('C-440 · 内部指定待决不能让用药前的本人提前知道刀口', async () => {
  const { advance, gameId, registry } = await nightQueryTable(4, 5);
  const state = await advance('NIGHT_SEER');
  const record = await registry.getGame(gameId);
  if (!record) throw new Error('缺少对局');
  expect(state.night?.killTarget).toBe(5);
  const ctx = project({ state, events: record.events, pending: 'witch', observer: 4 });
  expect(ctx.pending).toBe('witch');
  expect(ctx.knowledge.knownKillTarget).toBeNull();
});

it('C-440 · 已结束遗言的出局者可主动查看真相，普通视图仍只显示等待', async () => {
  const { advance, get, read } = await nightQueryTable(4, 4);
  await advance('NIGHT_WOLF_CHAT');
  await advance('NIGHT_SEER');
  expect((await get('/truth')).statusCode).toBe(200);
  const { view, timer } = await read('witch');
  expect(view.knowledge.knownKillTarget).toBeNull();
  expect(timer).toBeNull();
});

it('C-441 · 存活狼的狼聊、首投和重投都保留本席时钟与行动范围', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubEnv('HOWL_WOLF_CHAT_MS', '46000');
  vi.stubEnv('HOWL_WOLF_VOTE_MS', '17000');
  const { advance, get, read, channels, gameId } = await nightQueryTable(3, 6);
  for (const [phase, pending, totalSeconds, targets] of [
    ['NIGHT_WOLF_CHAT', 'chat', 46, []],
    ['NIGHT_WOLVES', 'wolf-vote', 17, [1, 4, 5, 7, 9]],
    ['NIGHT_WOLF_RUNOFF', 'wolf-runoff', 17, [1, 5]],
  ] as const) {
    const state = await advance(phase);
    const gate = channels.turnFor(gameId);
    const key = turnKey(phase, state.day, 3);
    gate.report(key, 'ready');
    const startedAt = await gate.waitForReady(key);
    vi.setSystemTime(startedAt + 3000);
    const { timer, view } = await read('witch');
    expect(view.pending).toBe(pending);
    expect(view.legalTargets).toEqual(targets);
    expect(timer).toEqual({ phase, startedAt, totalSeconds, remainingSeconds: totalSeconds - 3 });
    expect((await get('/timer')).json()).toEqual(timer);
  }
});

it('C-441 · 已确认的狼保留队伍票型，等队友时不再计个人回合', async () => {
  const { advance, get, read, registry, gameId } = await nightQueryTable(3, 6);
  await advance('NIGHT_WOLF_CHAT');
  const state = await advance('NIGHT_WOLVES');
  const record = await registry.getGame(gameId);
  if (!record) throw new Error('缺少对局');
  const result = step(state, {
    type: 'WOLF_VOTE',
    seat: 3,
    target: 1,
    confirmed: true,
    ts: Date.now(),
  });
  expect(result.state.phase).toBe('NIGHT_WOLVES');
  expect(result.state.wolfVotes).toContainEqual({ seat: 3, target: 1, confirmed: true });
  await registry.appendEvents(record, result.events);
  const { timer, view } = await read('vote');
  expect(view.wolfVoteOpen).toBe(true);
  expect(view.pending).toBeNull();
  expect(view.legalTargets).toEqual([]);
  expect(view.privateEvents).toContainEqual(result.events[0]);
  expect(timer).toBeNull();
  expect((await get('/timer')).json()).toEqual({
    phase: 'NIGHT',
    startedAt: null,
    remainingSeconds: 0,
    totalSeconds: null,
  });
});

it('C-440 · 白天合法票不被错误的查询提示替换', async () => {
  const { app, gameId, host, api } = await votingGame(3);
  try {
    const expected = await api.game(gameId);
    expect(expected.view.pending).toBe('vote');
    expect(expected.view.legalTargets).toContain('abstain');
    const result = await app.inject({
      method: 'GET',
      url: '/api/games/' + gameId + '?pending=shoot',
      headers: { cookie: 'session=' + host.session.id },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json().view).toEqual(expected.view);
  } finally {
    await app.close();
  }
});
