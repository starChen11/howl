import { describe, expect, it, onTestFinished } from 'vitest';

import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { sheriffOrderOptions } from '@engine/phases/sheriff';
import { currentSpeaker } from '@engine/phases/day';
import { pendingVoters } from '@engine/phases/vote';
import type { Action } from '@shared/actions';
import type { Phase, SeatId } from '@shared/domain';
import type { PendingDecision, ProjectedContext } from '@shared/project';
import type { TruthView } from '@shared/truth';
import { buildApp } from '@server/app';
import { decisionOutcomeReport } from '@server/ai/decision-outcome';
import { buildTimeline } from '@server/replay/snapshot';
import { buildTruth } from '@server/view/truth';
import { runGame } from '@server/orchestrator';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { signupSeats } from '../fixtures/sheriff';

/** 固定种子下 5 号是猎人，6、7 号是村民。两名首夜死者按座次留遗言。 */
async function table(
  playerSeat: SeatId,
  kill: SeatId,
  poison?: SeatId,
  sheriff?: SeatId,
  duringSignup = false,
) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const app = buildApp({ store });
  onTestFinished(async () => {
    await app.close();
  });
  const session = await registry.createSession();
  let record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 20_261_117,
    playerSeat,
    aiMode: 'scripted',
  });

  async function act(action: Action) {
    const result = await registry.submit(session, record, action, registry.stateOf(record).seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    record = result.record;
  }

  const wolves = [2, 3, 8] as const;
  for (const seat of wolves) await act({ type: 'WOLF_READY', seat, ts: 1 });
  for (const seat of wolves) await act({ type: 'WOLF_VOTE', seat, target: kill, ts: 2 });
  await act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: 3 });
  if (poison) await act({ type: 'WITCH_ACT', seat: 4, potion: 'poison', target: poison, ts: 4 });
  else await act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: 4 });
  if (!duringSignup) {
    const signup = signupSeats(registry.stateOf(record), sheriff ? [sheriff] : []);
    record = await registry.appendEvents(record, signup.events);
    if (sheriff) {
      await act({ type: 'SPEECH', seat: sheriff, text: '我要警徽', ts: 101 });
      await act({ type: 'SHERIFF_WITHDRAW', seat: sheriff, withdraw: false, ts: 102 });
    }
  }

  function get(suffix = '') {
    return app.inject({
      method: 'GET',
      headers: { cookie: `session=${session.id}` },
      url: `/api/games/${record.gameId}${suffix}`,
    });
  }

  async function check(phase: Phase, pending: PendingDecision, allowed: boolean) {
    const state = registry.stateOf(record);
    expect(state.phase).toBe(phase);
    const before = await get();
    const truth = await get('/truth');
    const refreshed = await get();
    expect(truth.statusCode).toBe(allowed ? 200 : 403);
    if (allowed) expect(truth.json<TruthView>().seats).toHaveLength(9);
    else expect(truth.json()).toEqual({ error: 'TRUTH_LOCKED', message: expect.any(String) });
    for (const response of [before, refreshed]) {
      expect(response.statusCode).toBe(200);
      const body = response.json<{
        version: number;
        view: ProjectedContext;
        truthAvailable: boolean;
      }>();
      expect(body.version).toBe(state.seq);
      expect(body.view.pending).toBe(pending);
      expect(body.view).not.toHaveProperty('truthAvailable');
      expect(body.truthAvailable).toBe(allowed);
    }
  }

  const skip = (seat: SeatId) => act({ type: 'SPEECH_SKIP', seat, ts: 103 });
  async function runDefault() {
    record = (
      await runGame({
        registry,
        session,
        gameId: record.gameId,
        maxSteps: 1,
        input: {
          async read() {
            return { kind: 'skip' };
          },
          close() {},
        },
        output: { emit() {}, async flush() {} },
        decide: async () => ({ action: undefined, degraded: true }),
      })
    ).record;
    return record;
  }
  return { act, check, skip, get, runDefault, state: () => registry.stateOf(record) };
}

describe('RFC-013 AC-12 · 真相入口与读取权限同步到本人最后一个决定', () => {
  it.each([
    { name: '猎人开枪', sheriff: undefined, shoot: true, badge: undefined },
    { name: '猎人警长开枪再交徽', sheriff: 5, shoot: true, badge: 1 },
    { name: '猎人警长放弃开枪再撕徽', sheriff: 5, shoot: false, badge: 'tear' },
  ] as const)('5 号等 7 号遗言时锁定，$name 后才开放', async ({ sheriff, shoot, badge }) => {
    const { act, check, skip } = await table(5, 5, 7, sheriff);
    await check('DAY_LAST_WORDS', 'last-words', false);
    await act({ type: 'SPEECH', seat: 5, text: '等我开枪', ts: 103 });
    await check('DAY_LAST_WORDS', null, false);
    await skip(7);
    await check('NIGHT_HUNTER_SHOOT', 'shoot', false);
    await act({
      type: 'HUNTER_SHOOT',
      seat: 5,
      ts: 104,
      ...(shoot ? { target: 2 as const } : {}),
    });
    if (badge) {
      await check('DAY_BADGE_TRANSFER', 'badge-transfer', false);
      await act({ type: 'BADGE_TRANSFER', seat: 5, target: badge, ts: 105 });
    }
    await check(badge === 1 ? 'DAY_SHERIFF_ORDER' : 'DAY_SPEECH', null, true);
  });

  it('猎人警长击中最后一位神职后直接终局，无须等不会发生的移徽', async () => {
    const { act, check, skip } = await table(5, 5, 1, 5);
    await skip(1);
    await skip(5);
    await check('NIGHT_HUNTER_SHOOT', 'shoot', false);
    await act({ type: 'HUNTER_SHOOT', seat: 5, target: 4, ts: 104 });
    await check('FINISHED', null, true);
  });

  it('6 号警长说完遗言，等 7 号时和移徽前都锁定，移交后立即开放', async () => {
    const { act, check, skip } = await table(6, 6, 7, 6);
    await skip(6);
    await check('DAY_LAST_WORDS', null, false);
    await skip(7);
    await check('DAY_BADGE_TRANSFER', 'badge-transfer', false);
    await act({ type: 'BADGE_TRANSFER', seat: 6, target: 1, ts: 104 });
    await check('DAY_SHERIFF_ORDER', null, true);
  });

  it('6 号警长等 5 号猎人开枪时仍要移徽，撕徽后立即开放', async () => {
    const { act, check, skip } = await table(6, 5, 6, 6);
    await check('DAY_LAST_WORDS', null, false);
    await skip(5);
    await skip(6);
    await check('NIGHT_HUNTER_SHOOT', null, false);
    await act({ type: 'HUNTER_SHOOT', seat: 5, ts: 104 });
    await check('DAY_BADGE_TRANSFER', 'badge-transfer', false);
    await act({ type: 'BADGE_TRANSFER', seat: 6, target: 'tear', ts: 105 });
    await check('DAY_SPEECH', null, true);
  });

  it.each([5, 6] as const)('猎人击中警长后，只锁定尚需移徽的警长（%i 号视角）', async (player) => {
    const { act, check, skip } = await table(player, 5, 7, 6);
    await skip(5);
    await skip(7);
    await check('NIGHT_HUNTER_SHOOT', player === 5 ? 'shoot' : null, false);
    await act({ type: 'HUNTER_SHOOT', seat: 5, target: 6, ts: 104 });
    await check('DAY_BADGE_TRANSFER', player === 6 ? 'badge-transfer' : null, player === 5);
    await act({ type: 'BADGE_TRANSFER', seat: 6, target: 1, ts: 105 });
    await check('DAY_SHERIFF_ORDER', null, true);
  });

  it.each([
    { player: 5, kill: 6, poison: 5, other: 6 },
    { player: 6, kill: 6, poison: 7, other: 7 },
  ] as const)(
    '中毒猎人或村民（$player 号）说完即开放，无需等其他遗言',
    async ({ player, kill, poison, other }) => {
      const { check, skip } = await table(player, kill, poison);
      await check('DAY_LAST_WORDS', 'last-words', false);
      await skip(player);
      await check('DAY_LAST_WORDS', null, true);
      await skip(other);
      await check('DAY_SPEECH', null, true);
    },
  );
});

describe('C-478 · 末票跨夜后真相权限与私密记录隔离不变', () => {
  it.each([
    { playerSeat: 6 as const, allowed: true, label: '已出局无待决定的 6 号', runoff: false },
    { playerSeat: 6 as const, allowed: true, label: '再次平票时已出局的 6 号', runoff: true },
    { playerSeat: 7 as const, allowed: false, label: '仍存活的 7 号', runoff: false },
  ])(
    '$label 在 9 号末票跨夜补位后遵守原鉴权与私密投影隔离',
    async ({ playerSeat, allowed, runoff }) => {
      const store = new InMemoryMetaStore();
      const registry = new GameRegistry(store);
      const app = buildApp({ store });
      onTestFinished(async () => {
        await app.close();
      });
      const session = await registry.createSession();
      const otherSession = await registry.createSession();
      let record = await registry.createGame(session, {
        mode: 'slaughter-side',
        seed: 20_261_117,
        playerSeat,
        aiMode: 'scripted',
      });

      let ts = 1;
      const act = async (action: Action) => {
        const result = await registry.submit(session, record, action, registry.stateOf(record).seq);
        if (!result.ok) throw new Error(result.code);
        expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
        record = result.record;
      };

      for (const seat of [2, 3, 8] as const) await act({ type: 'WOLF_READY', seat, ts: ts++ });
      for (const seat of [2, 3, 8] as const) {
        await act({ type: 'WOLF_VOTE', seat, target: 6, ts: ts++ });
      }
      await act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: ts++ });
      await act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: ts++ });
      record = await registry.appendEvents(
        record,
        signupSeats(registry.stateOf(record), []).events,
      );
      await act({ type: 'SPEECH_SKIP', seat: 6, ts: ts++ });
      for (
        let guard = 0;
        guard < 20 && registry.stateOf(record).phase === 'DAY_SPEECH';
        guard += 1
      ) {
        const speaker = currentSpeaker(registry.stateOf(record));
        if (speaker === undefined) break;
        await act({ type: 'SPEECH_SKIP', seat: speaker, ts: ts++ });
      }
      expect(registry.stateOf(record).phase).toBe('DAY_VOTE');
      // 若玩家是存活的 7 号，先由本人正常弃权，让剩余 AI 经 runGame 完成至 9 号末票补位。
      if (playerSeat === 7) {
        await act({ type: 'VOTE', seat: 7, target: 'abstain', ts: ts++ });
      }
      if (runoff) {
        for (const seat of [1, 2, 3, 4, 5, 7, 8, 9] as const) {
          await act({ type: 'VOTE', seat, target: seat <= 4 ? 7 : 8, ts: ts++ });
        }
        for (const seat of [7, 8] as const) await act({ type: 'SPEECH_SKIP', seat, ts: ts++ });
      }
      const votePhase = runoff ? 'DAY_VOTE_RUNOFF' : 'DAY_VOTE';
      expect(registry.stateOf(record).phase).toBe(votePhase);
      const remainingVoters = pendingVoters(registry.stateOf(record));
      const ran = await runGame({
        registry,
        session,
        gameId: record.gameId,
        input: {
          async read() {
            return { kind: 'skip' };
          },
          close() {},
        },
        output: { emit() {}, async flush() {} },
        decide: async ({ seat, phase }) => {
          if (phase === votePhase && seat === 9) {
            return { action: undefined, degraded: true, timedOut: true };
          }
          return {
            action: {
              type: 'VOTE',
              ts: ts++,
              seat: seat as SeatId,
              target: runoff ? (seat <= 3 ? 7 : 8) : 'abstain',
            },
          };
        },
        maxSteps: remainingVoters.length,
      });
      record = ran.record;
      expect(registry.stateOf(record).phase).toBe('NIGHT_WOLF_CHAT');
      expect(registry.stateOf(record).day).toBe(2);

      const degraded9 = record.events.filter((event) => event.type === 'DEGRADED').at(-1);
      expect(degraded9?.visibleTo).toBe('self:9');
      const state = registry.stateOf(record);
      const cast = record.events.filter((e) => e.type === 'VOTE_CAST').at(-1);
      expect(cast?.payload).toMatchObject({ seat: 9, target: runoff ? 7 : 'abstain' });
      expect(cast?.visibleTo).toBe('self:9');
      expect(record.events.filter((e) => e.type === 'VOTE_REVEALED').at(-1)?.seq).toBeLessThan(
        degraded9?.seq ?? 0,
      );
      expect(
        decisionOutcomeReport(record.gameId, record).find(
          (e) => e.seat === 9 && e.phase === votePhase,
        ),
      ).toMatchObject({
        status: 'degraded',
        day: 1,
        eventSeq: cast?.seq,
        degradedSeq: degraded9?.seq,
        reason: 'timeout',
      });
      expect(
        buildTimeline(state, record.events, playerSeat).find((e) => e.seq === degraded9?.seq),
      ).toMatchObject({
        day: 1,
        phase: votePhase,
        degradation: { seat: 9, action: 'vote', reason: 'timeout' },
      });
      const snapshot = structuredClone(record.events);
      const noProof = [{ seat: 9, day: 2 }];
      expect(buildTruth(state, record.events).degraded).toEqual(noProof);
      expect(buildTruth(state, record.events, { ...record, gameId: 'other' }).degraded).toEqual(
        noProof,
      );
      const outcomes = record.decisionOutcomes ?? [];
      const bad = outcomes.map((e) =>
        e.degradedSeq === degraded9?.seq ? { ...e, eventSeq: 1 } : e,
      );
      expect(
        buildTruth(state, record.events, { gameId: record.gameId, decisionOutcomes: bad }).degraded,
      ).toEqual(noProof);
      expect(buildTruth(state, record.events, record).degraded).toEqual([{ seat: 9, day: 1 }]);
      expect(record.events).toEqual(snapshot);

      // 他人会话仍拿 404。
      const foreign = await app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}/truth`,
        headers: { cookie: `session=${otherSession.id}` },
      });
      expect(foreign.statusCode).toBe(404);

      // 普通主视图权限与私密过滤不变。
      const main = await app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}`,
        headers: { cookie: `session=${session.id}` },
      });
      expect(main.statusCode).toBe(200);
      const mainBody = main.json<{
        truthAvailable: boolean;
        view: ProjectedContext;
      }>();
      expect(mainBody.truthAvailable).toBe(allowed);
      const seenSeqs = [
        ...mainBody.view.publicEvents.map((event) => event.seq),
        ...mainBody.view.privateEvents.map((event) => event.seq),
      ];
      expect(seenSeqs).not.toContain(degraded9?.seq);

      // 真相路由仅在原鉴权通过后返回按第 1 天归档的补位记录。
      const truthRes = await app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}/truth`,
        headers: { cookie: `session=${session.id}` },
      });
      expect(truthRes.statusCode).toBe(allowed ? 200 : 403);
      if (allowed) {
        expect(truthRes.json<TruthView>().degraded).toEqual([{ seat: 9, day: 1 }]);
      } else {
        expect(truthRes.json()).toEqual({ error: 'TRUTH_LOCKED', message: expect.any(String) });
      }
    },
  );
});

describe('C-479 · 自动处理枪权或警徽后直接入夜', () => {
  it.each([
    { phase: 'DAY_HUNTER_SHOOT', seat: 5, event: 'HUNTER_SHOOT', visibleTo: 'public' },
    { phase: 'DAY_BADGE_TRANSFER', seat: 2, event: 'BADGE_DESTROYED', visibleTo: 'public' },
    { phase: 'NIGHT_HUNTER_SHOOT', seat: 5, event: 'HUNTER_SHOOT', visibleTo: 'server' },
  ] as const)(
    '$phase 的真相和复盘应留在首日，局内只显示有权查看的提醒',
    async ({ phase, seat, event, visibleTo }) => {
      const early = phase === 'NIGHT_HUNTER_SHOOT';
      const player = early ? 2 : 6;
      const { act, get, skip, state, runDefault } = await table(
        player,
        early ? 5 : 6,
        undefined,
        phase === 'DAY_BADGE_TRANSFER' ? 2 : undefined,
        early,
      );
      if (early) {
        await act({ type: 'SELF_EXPOSE', seat: 2, ts: 103 });
      } else {
        await skip(6);
        if (phase === 'DAY_BADGE_TRANSFER') {
          const option = sheriffOrderOptions(state())[0];
          if (!option) throw new Error('缺少发言顺序');
          await act({ type: 'SHERIFF_ORDER', seat: 2, ts: 104, ...option });
          await act({ type: 'SELF_EXPOSE', seat: 2, ts: 105 });
        } else {
          for (let n = 0; n < 9 && state().phase === 'DAY_SPEECH'; n++) {
            const speaker = currentSpeaker(state());
            if (speaker === undefined) throw new Error('缺少发言人');
            await skip(speaker);
          }
          for (const voter of pendingVoters(state())) {
            await act({ type: 'VOTE', seat: voter, target: voter === 5 ? 'abstain' : 5, ts: 106 });
          }
        }
      }
      if (seat === 5) await skip(5);
      expect(state()).toMatchObject({ day: 1, phase });
      const record = await runDefault();
      expect(state()).toMatchObject({ day: 2, phase: 'NIGHT_WOLF_CHAT' });
      const row = record.decisionOutcomes?.at(-1);
      expect(row).toMatchObject({ day: 1, phase, seat, visibleTo, status: 'degraded' });
      expect(record.events.find((e) => e.seq === row?.eventSeq)?.type).toBe(event);
      const truth = await get('/truth');
      expect(truth.statusCode).toBe(200);
      expect.soft(truth.json<TruthView>().degraded).toEqual([{ seat, day: 1 }]);
      if (!row?.degradedSeq || !row.eventSeq) throw new Error('缺少原动作或补位');
      // 缺少账本、重复引用或原动作不符时，保留补位写入时的日期。
      const recorded = [{ seat, day: 2 }];
      expect(buildTruth(state(), record.events).degraded).toEqual(recorded);
      for (const entries of [[row, row], [{ ...row, seat: 7 }], [{ ...row, actionType: 'VOTE' }]]) {
        expect(
          buildTruth(state(), record.events, { gameId: record.gameId, decisionOutcomes: entries })
            .degraded,
        ).toEqual(recorded);
      }
      const mismatched = record.events.map((e) =>
        e.seq === row.eventSeq ? { ...e, payload: { seat: 7, target: null } } : e,
      );
      expect(buildTruth(state(), mismatched, record).degraded).toEqual(recorded);
      const timeline = buildTimeline(state(), record.events, player);
      expect
        .soft(timeline.find((e) => e.seq === row?.degradedSeq))
        .toMatchObject({ day: 1, phase: early ? 'DAY_HUNTER_SHOOT' : phase });
      const { view } = (await get()).json<{ view: ProjectedContext }>();
      const times = buildEventTimes(view);
      const notices = fallbackNotices(view, times, null);
      const night = view.publicEvents.filter((e) => e.type === 'NIGHT_STARTED').at(-1);
      expect(times.get(night?.seq ?? 0)).toBe('第 2 夜');
      if (early) {
        expect(notices).toEqual([]);
        expect(times.has(row?.degradedSeq ?? 0)).toBe(false);
      } else {
        expect(notices).toHaveLength(1);
        expect.soft(notices[0]?.detail).toMatch(/^第 1 天 · /);
        expect.soft(times.get(row.degradedSeq)).toBe('第 1 天');
        const otherSeat = view.publicEvents.map((e) =>
          e.seq === row.eventSeq ? { ...e, payload: { seat: 7, target: null } } : e,
        );
        expect(buildEventTimes({ ...view, publicEvents: otherSeat }).get(row.degradedSeq)).toBe(
          '第 2 夜',
        );
        const later = view.publicEvents.map((e) =>
          e.seq === row.degradedSeq ? { ...e, seq: e.seq + 1 } : e,
        );
        expect(buildEventTimes({ ...view, publicEvents: later }).get(row.degradedSeq + 1)).toBe(
          '第 2 夜',
        );
      }
    },
  );
});
