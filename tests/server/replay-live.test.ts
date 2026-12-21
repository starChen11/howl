import { expect, it } from 'vitest';
import { buildEventTimes, buildWolfLines } from '@client/app-helpers';
import type { GameViewResponse } from '@client/api';
import { scriptedAgent } from '@server/ai/agent';
import { buildApp } from '@server/app';
import { project } from '@server/project';
import { buildTimeline } from '@server/replay/snapshot';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { finishedGame } from '../fixtures/finished-replay';

it('首夜只有本人狼聊时无需暴露开局事件，也和同局时间线同夜', async () => {
  const store = new InMemoryMetaStore(),
    registry = new GameRegistry(store);
  const session = await registry.createSession();
  const game = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 20261117,
    playerSeat: 2,
  });
  const path = '/api/games/' + game.gameId;
  const headers = { cookie: 'session=' + session.id };
  const app = buildApp({ store });
  try {
    const write = await app.inject({
      method: 'POST',
      url: path + '/actions',
      headers,
      payload: {
        action: { type: 'WOLF_CHAT', ts: 2, seat: 2, text: '我想再听一轮。' },
        expectedVersion: registry.stateOf(game).seq,
      },
    });
    expect(write.statusCode).toBe(200);
    const read = await app.inject({ method: 'GET', url: path, headers });
    expect(read.statusCode).toBe(200);
    const { view } = read.json<GameViewResponse>();
    expect([view.day, view.phase, view.publicEvents]).toEqual([1, 'NIGHT', []]);
    expect(view.privateEvents.map((e) => [e.seq, e.type])).toEqual([[2, 'WOLF_CHAT_POSTED']]);
    const record = await registry.getGame(game.gameId);
    if (!record) throw new Error('测试对局缺失');
    expect(
      buildTimeline(registry.stateOf(record), record.events, 2).find((e) => e.seq === 2),
    ).toMatchObject({ day: 1, phase: 'NIGHT_WOLF_CHAT' });
    expect(buildWolfLines(view, buildEventTimes(view))).toMatchObject([{ id: 2, when: '第 1 夜' }]);
  } finally {
    await app.close();
  }
});

it('本人最终投影里首夜的聊天和准备仍属第一夜，后续狼聊跟随各夜边界', async () => {
  const { registry, record } = await finishedGame();
  const state = registry.stateOf(record);
  const view = project({ state, events: record.events, observer: 2, pending: null });
  const dates = buildEventTimes(view);
  const chats = view.privateEvents.filter(
    (e) => e.type === 'WOLF_CHAT_POSTED' || e.type === 'WOLF_READY_MARKED',
  );
  expect([...view.publicEvents, ...view.privateEvents].some((e) => e.type === 'GAME_STARTED')).toBe(
    false,
  );
  expect(chats.slice(0, 6).map((e) => e.seq)).toEqual([2, 3, 4, 5, 6, 7]);
  const when = buildWolfLines(view, dates).map((line) => line.when);
  expect(when).toContain('第 2 夜');
  const timeline = buildTimeline(state, record.events, 2);
  for (const event of chats) {
    const entry = timeline.find((e) => e.seq === event.seq);
    expect(entry?.day).toBeGreaterThan(0);
    expect(dates.get(event.seq)).toBe('第 ' + entry?.day + ' 夜');
  }
  const old = chats.at(-1);
  if (!old) throw new Error('缺少历史样本');
  const partial = { ...view, day: 4, publicEvents: [], privateEvents: [old] };
  expect(buildEventTimes(partial).get(old.seq)).toBe('时间未知');
});

it('撕徽只改变后续票权，唱票按当时标注，旧快照正文原样读取', async () => {
  let torn = false;
  const { record } = await finishedGame(
    undefined,
    async (input) => {
      const decision = await scriptedAgent(input);
      const action = decision.action;
      if (action?.type === 'BADGE_TRANSFER') {
        torn = true;
        return { action: { ...action, target: 'tear' as const } };
      }
      if (!torn && action?.type === 'VOTE' && action.seat !== 4)
        return { action: { ...action, target: 4 as const } };
      return decision;
    },
    undefined,
    'slaughter-all',
  );
  expect(record.events.filter((e) => e.type === 'REJECTED')).toHaveLength(0);
  expect(torn).toBe(true);
  const data = ReplaySnapshotSchema.parse(record.snapshot);
  const entries = data.timeline.filter((e) => e.evidence?.kind === 'ballot');
  const [first, ...later] = entries;
  expect(first?.text).toContain('警长 4 号');
  expect(first?.text).toContain('1.5 票');
  expect(later).toHaveLength(2);
  for (const entry of later) {
    expect(entry.evidence).toMatchObject({ kind: 'ballot', sheriffSeat: null });
    expect(entry.text).toContain('当时无警长');
    expect(entry.text).not.toContain('1.5 票');
  }
  const legacy = '2 号投 3 号｜折算票（本局无警长）：3 号 1 票';
  expect(
    ReplaySnapshotSchema.parse({ ...data, timeline: [{ ...first, text: legacy }] }).timeline[0]
      ?.text,
  ).toBe(legacy);
});
