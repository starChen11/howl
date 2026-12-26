import { describe, expect, it } from 'vitest';

import { applyEvent } from '@engine/apply';
import { createEmptyState } from '@engine/init';
import { currentSpeaker } from '@engine/phases/day';
import { pendingSignups, pendingWithdrawals } from '@engine/phases/sheriff';
import { pendingVoters } from '@engine/phases/vote';
import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';
import type { EventEnvelope, GameEvent } from '@shared/events';
import { TruthViewSchema } from '@shared/truth';
import { buildApp } from '@server/app';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { buildTruth, canSeeTruth } from '@server/view/truth';
import {
  isSheriffPhase,
  sheriffActionFor,
  skipSheriffElectionInRegistry,
} from '../helpers/sheriff';

/**
 * RFC-013 §5 AC-9 / AC-12：真相视图只对已出局者开放（SEC-6）。
 */

/** 把玩家席位在夜里杀掉，进入「出局后」的局面。 */
async function gameWithDeadPlayer(store: InMemoryMetaStore) {
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const playerSeat = 3;
  const record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 15,
    playerSeat,
  });

  let current = record;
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
    const r = await registry.submit(
      session,
      current,
      {
        type: 'WOLF_CHAT',
        ts: 1,
        seat: wolf,
        text: '',
      } as never,
      state.seq,
    );
    if (!r.ok) break;
    current = r.record;
    const ready = await registry.submit(
      session,
      current,
      { type: 'WOLF_READY', ts: 1, seat: wolf } as never,
      registry.stateOf(current).seq,
    );
    if (!ready.ok) break;
    current = ready.record;
  }

  // 狼刀玩家自己 → 玩家出局
  {
    const state = stateOf();
    const wolf = state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
    if (wolf !== undefined) {
      const r = await registry.submit(
        session,
        current,
        {
          type: 'WOLF_KILL',
          ts: 1,
          seat: wolf,
          target: playerSeat as never,
        } as never,
        state.seq,
      );
      if (r.ok) current = r.record;
    }
  }
  for (const type of ['SEER_CHECK', 'WITCH_ACT'] as const) {
    const state = stateOf();
    const actor =
      type === 'SEER_CHECK'
        ? state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat
        : state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
    if (actor === undefined) continue;
    const action =
      type === 'WITCH_ACT'
        ? { type, ts: 1, seat: actor, potion: 'none' as const }
        : {
            type,
            ts: 1,
            seat: actor,
            target: state.seats.find((seat) => seat.alive && seat.role !== 'seer')?.seat,
          };
    const r = await registry.submit(session, current, action as never, state.seq);
    if (!r.ok) break;
    current = r.record;
  }

  // RFC-022：首夜结算后先进竞选；全员不上警后才公布死讯（死亡此时才落地）。
  if (registry.stateOf(current).phase === 'DAY_SHERIFF_SIGNUP') {
    current = await skipSheriffElectionInRegistry(registry, session, current);
  }

  return { registry, session, record: current, playerSeat };
}

describe('AC-12 · 活着的玩家请求真相 → 403', () => {
  it('对局进行中 /truth 被拒绝（SEC-6）', async () => {
    const store = new InMemoryMetaStore();
    const app = buildApp({ store });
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
      method: 'GET',
      url: `/api/games/${gameId}/truth`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(expect.objectContaining({ error: 'TRUTH_LOCKED' }));
  });
});

describe('AC-9 / AC-10 · 出局后能看真相，且全席位身份齐全', () => {
  it('玩家出局后 /truth 返回九个席位与角色标签', async () => {
    const store = new InMemoryMetaStore();
    const { registry, session, record, playerSeat } = await gameWithDeadPlayer(store);

    const state = registry.stateOf(record);
    expect(state.seats.find((seat) => seat.seat === playerSeat)?.alive).toBe(false);
    expect(canSeeTruth(state, playerSeat)).toBe(true);

    const app = buildApp({ store, bus: new StreamBus() });
    const res = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/truth`,
      headers: { cookie: `session=${session.id}` },
    });

    expect(res.statusCode).toBe(200);
    const truth = res.json<{ seats: { seat: number; roleLabel: string; alive: boolean }[] }>();
    expect(truth.seats).toHaveLength(9);
    expect(truth.seats.find((seat) => seat.seat === playerSeat)?.alive).toBe(false);
    for (const seat of truth.seats) expect(seat.roleLabel.length).toBeGreaterThan(0);
  });

  it('buildTruth 的返回值只读：改它不影响引擎状态', async () => {
    const store = new InMemoryMetaStore();
    const { registry, record } = await gameWithDeadPlayer(store);
    const before = JSON.stringify(registry.stateOf(record));

    buildTruth(registry.stateOf(record), record.events);

    expect(JSON.stringify(registry.stateOf(record))).toBe(before);
  });
});

describe('AC-9 · 夜间行动结果真的落到对应席位', () => {
  it('狼刀记在狼头上、查验记在预言家头上', async () => {
    const store = new InMemoryMetaStore();
    const { registry, session, record, playerSeat } = await gameWithDeadPlayer(store);
    const state = registry.stateOf(record);
    const truth = buildTruth(state, record.events);

    expect(truth.deaths.length).toBeGreaterThan(0);

    const wolfSeats = state.seats.filter((seat) => seat.role === 'wolf').map((seat) => seat.seat);
    for (const wolf of wolfSeats) {
      const seat = truth.seats.find((candidate) => candidate.seat === wolf);
      expect(
        seat?.actions.some((action) => action.includes('袭击')),
        `wolf ${wolf}`,
      ).toBe(true);
    }

    const seer = state.seats.find((seat) => seat.role === 'seer')?.seat;
    if (seer !== undefined) {
      const seat = truth.seats.find((candidate) => candidate.seat === seer);
      expect(seat?.actions.some((action) => action.includes('查验'))).toBe(true);
    }

    // 出局记录带死因（不再是 pendingDeaths）
    expect(truth.deaths.some((death) => death.cause.length > 0)).toBe(true);
    void playerSeat;
    void session;
  });
});

describe('AC-11 · 真相视图零副作用', () => {
  it('请求前后事件流完全相等', async () => {
    const store = new InMemoryMetaStore();
    const { registry, session, record } = await gameWithDeadPlayer(store);
    const before = JSON.stringify((await registry.getGame(record.gameId))?.events);

    const app = buildApp({ store, bus: new StreamBus() });
    const res = await app.inject({
      method: 'GET',
      url: `/api/games/${record.gameId}/truth`,
      headers: { cookie: `session=${session.id}` },
    });
    expect(res.statusCode).toBe(200);

    const after = JSON.stringify((await registry.getGame(record.gameId))?.events);
    expect(after).toBe(before);
  });
});

describe('AC-9 · 女巫与猎人的动作也有记录', () => {
  it('用药与开枪各自记到对应席位', async () => {
    const state = {
      seats: [
        { seat: 1, role: 'witch', alive: true },
        { seat: 2, role: 'hunter', alive: false },
        { seat: 3, role: 'villager', alive: true },
      ],
    } as never;
    const events = [
      { seq: 1, type: 'WITCH_POTION_USED', payload: { potion: 'poison', target: 3 } },
      { seq: 2, type: 'HUNTER_SHOOT', payload: { seat: 2, target: 3 } },
    ] as never;

    const truth = buildTruth(state, events);
    expect(truth.seats.find((seat) => seat.seat === 1)?.actions.join('')).toContain('毒药');
    expect(truth.seats.find((seat) => seat.seat === 2)?.actions.join('')).toContain('开枪');
  });
});

describe('C-154 · 死后的动作不再记到已出局席位', () => {
  it('狼在死后不再被记「袭击」', async () => {
    const state = {
      seats: [
        { seat: 1, role: 'wolf', alive: false },
        { seat: 2, role: 'wolf', alive: true },
        { seat: 3, role: 'villager', alive: true },
      ],
    } as never;
    const events = [
      { seq: 1, type: 'PLAYER_DIED', payload: { seat: 1, cause: 'lynch' } },
      { seq: 2, type: 'WOLF_KILL_CHOSEN', payload: { target: 3 } },
    ] as never;

    const truth = buildTruth(state, events);
    expect(truth.seats.find((seat) => seat.seat === 1)?.actions).toEqual([]);
    expect(truth.seats.find((seat) => seat.seat === 2)?.actions.join('')).toContain('袭击');
  });
});

describe('C-155 · 夜晚死亡属于第 N 天', () => {
  it('第一夜死亡记为第 1 天，而不是第 0 天', async () => {
    const store = new InMemoryMetaStore();
    const { registry, record } = await gameWithDeadPlayer(store);
    const truth = buildTruth(registry.stateOf(record), record.events);

    const first = truth.deaths[0];
    expect(first?.day).toBeGreaterThanOrEqual(1);
  });

  it('第二个夜晚的死亡记为第 2 天', () => {
    const state = { seats: [{ seat: 1, role: 'villager', alive: false }] } as never;
    const events = [
      { seq: 1, type: 'PHASE_CHANGED', payload: { from: 'DAY_ANNOUNCE', to: 'NIGHT_WOLF_CHAT' } },
      { seq: 2, type: 'PLAYER_DIED', payload: { seat: 1, cause: 'wolf' } },
    ] as never;
    // 只有 PHASE_CHANGED、没有 DAY_STARTED：夜 1
    expect(buildTruth(state, events).deaths[0]?.day).toBe(1);

    const secondNight = [
      { seq: 1, type: 'DAY_STARTED', payload: { day: 1 } },
      { seq: 2, type: 'PHASE_CHANGED', payload: { from: 'DAY_LYNCH', to: 'NIGHT_WOLF_CHAT' } },
      { seq: 3, type: 'PLAYER_DIED', payload: { seat: 1, cause: 'wolf' } },
    ] as never;
    expect(buildTruth(state, secondNight).deaths[0]?.day).toBe(2);
  });
});

describe('出局后仍待决定时不能看真相（防作弊）', () => {
  it('玩家是猎人、正等他决定开枪 → canSeeTruth 为 false', async () => {
    const { buildTruth, canSeeTruth } = await import('@server/view/truth');
    const { GameRegistry } = await import('@server/store/game-registry');
    const { InMemoryMetaStore } = await import('@server/store/meta-store');

    const registry = new GameRegistry(new InMemoryMetaStore());
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 2,
      playerSeat: 1,
    });

    let current = record;
    const stateOf = () => registry.stateOf(current);
    // 推进到「玩家猎人被杀、等他开枪」的那一刻
    while (stateOf().phase !== 'NIGHT_HUNTER_SHOOT') {
      const state = stateOf();
      const action = (() => {
        if (isSheriffPhase(state.phase)) return sheriffActionFor(state);
        switch (state.phase) {
          case 'NIGHT_WOLF_CHAT': {
            const wolf = state.seats.find(
              (seat) =>
                seat.alive &&
                seat.role === 'wolf' &&
                !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
            )?.seat;
            if (wolf !== undefined) {
              return { type: 'WOLF_CHAT', ts: 0, seat: wolf, text: '' };
            }
            const notReady = state.seats.find(
              (seat) =>
                seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
            )?.seat;
            return notReady === undefined
              ? undefined
              : { type: 'WOLF_READY', ts: 0, seat: notReady };
          }
          case 'NIGHT_WOLVES': {
            const wolf = state.seats.find((seat) => seat.alive && seat.role === 'wolf')?.seat;
            return wolf === undefined
              ? undefined
              : { type: 'WOLF_KILL', ts: 0, seat: wolf, target: 1 };
          }
          case 'NIGHT_SEER': {
            const seer = state.seats.find((seat) => seat.alive && seat.role === 'seer')?.seat;
            return seer === undefined
              ? undefined
              : { type: 'SEER_CHECK', ts: 0, seat: seer, target: 2 };
          }
          case 'NIGHT_WITCH': {
            const witch = state.seats.find((seat) => seat.alive && seat.role === 'witch')?.seat;
            return witch === undefined
              ? undefined
              : { type: 'WITCH_ACT', ts: 0, seat: witch, potion: 'none' };
          }
          case 'DAY_LAST_WORDS': {
            const seat = state.lastWords?.seats.find(
              (candidate) => !(state.lastWords?.spoken ?? []).includes(candidate),
            );
            return seat === undefined ? undefined : { type: 'SPEECH_SKIP', ts: 0, seat };
          }
          default:
            return undefined;
        }
      })();

      if (action === undefined) break;
      const result = await registry.submit(session, current, action as never, state.seq);
      if (!result.ok) break;
      current = result.record;
    }

    const state = stateOf();
    expect(state.phase).toBe('NIGHT_HUNTER_SHOOT');
    expect(canSeeTruth(state, 1)).toBe(false);
    // 数据本身还是能构造的；被拦住的是「能不能看」这道门
    expect(buildTruth(state, current.events).seats).toHaveLength(9);
  });
});

describe('真相视图包含每一夜的狼队票型（RUL-13）', () => {
  it('出局后能看到的真相里有 wolfVotes', async () => {
    const { runGame } = await import('@server/orchestrator');
    const { scriptedAgent } = await import('@server/ai/agent');
    const store = new InMemoryMetaStore();
    const registry = new GameRegistry(store);
    const session = await registry.createSession();
    const record = await registry.createGame(session, {
      mode: 'slaughter-side',
      seed: 3,
      playerSeat: 1,
    });

    const result = await runGame({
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
      decide: scriptedAgent,
      maxSteps: 400,
    });

    const truth = buildTruth(registry.stateOf(result.record), result.record.events);
    expect(truth.wolfVotes.length).toBeGreaterThan(0);
    expect(truth.wolfVotes[0]?.votes.length).toBeGreaterThan(0);
    for (const round of truth.wolfVotes) {
      for (const vote of round.votes) {
        expect(vote.seat).toBeGreaterThanOrEqual(1);
        if (vote.target !== 'abstain') expect(vote.target).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

/** 用引擎折叠逐条核对指定事件发生时的真实 state.day。 */
function engineDaysFor(events: readonly EventEnvelope[], type: EventEnvelope['type']): number[] {
  let state = createEmptyState();
  const days: number[] = [];
  for (const event of events as readonly GameEvent[]) {
    state = applyEvent(state, event);
    if (event.type === type) days.push(state.day);
  }
  return days;
}

/** 固定种子 20261117（1 预言家、2/3/8 狼、4 女巫、5 猎人、6/7/9 村民）的真引擎驱动。 */
async function createRealEngineTable(playerSeat: SeatId) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  let record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 20_261_117,
    playerSeat,
    aiMode: 'scripted',
  });
  let ts = 1;

  const stateOf = () => registry.stateOf(record);

  async function act(
    action: Action,
    options?: { speechSource?: 'speaker' | 'system' | 'uncertain' },
  ) {
    const result = await registry.submit(session, record, action, stateOf().seq, options);
    if (!result.ok) throw new Error(`提交失败：${result.code}`);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    record = result.record;
    return result.events;
  }

  async function appendDegraded(
    seat: SeatId,
    phase: string,
    visibleTo: EventEnvelope['visibleTo'],
    extra: { fallbackText?: string; speechSeq?: number; reason?: string } = {},
  ) {
    record = await registry.appendEvents(record, [
      {
        gameId: record.gameId,
        seq: stateOf().seq + 1,
        ts: ts++,
        type: 'DEGRADED',
        visibleTo,
        payload: { seat, phase, reason: extra.reason ?? 'timeout', ...extra },
      },
    ]);
  }

  async function skipElection(skipLastWords = false) {
    record = await skipSheriffElectionInRegistry(registry, session, record, { skipLastWords });
  }

  async function passDayToNight() {
    for (let guard = 0; guard < 20 && stateOf().phase === 'DAY_SPEECH'; guard += 1) {
      const speaker = currentSpeaker(stateOf());
      if (speaker === undefined) break;
      await act({ type: 'SPEECH_SKIP', seat: speaker, ts: ts++ });
    }
    expect(stateOf().phase).toBe('DAY_VOTE');
    for (let guard = 0; guard < 20 && stateOf().phase === 'DAY_VOTE'; guard += 1) {
      const voter = pendingVoters(stateOf())[0];
      if (voter === undefined) break;
      await act({ type: 'VOTE', seat: voter, target: 'abstain', ts: ts++ });
    }
    expect(stateOf().phase).toBe('NIGHT_WOLF_CHAT');
  }

  return {
    store,
    registry,
    session,
    recordOf: () => record,
    stateOf,
    act,
    appendDegraded,
    skipElection,
    passDayToNight,
    nextTs: () => ts++,
  };
}

describe('C-447 · 真相视图按真实引擎换日校准日期与狼票', () => {
  it('首日开枪、补位与自曝为第 1 天，次夜夜死与补位为第 2 天且原事件不变', async () => {
    const game = await createRealEngineTable(5);
    const wolves = [2, 3, 8] as const;

    // 第一夜：三狼刀 5 号猎人，预言家查 2 号，女巫不用药
    for (const seat of wolves) await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    for (const seat of wolves) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 5, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });

    // 首日竞选全员不上警 → 公布首夜死讯 → 5 号跳过遗言进入 NIGHT_HUNTER_SHOOT
    await game.skipElection(false);
    expect(game.stateOf().phase).toBe('DAY_LAST_WORDS');
    expect(canSeeTruth(game.stateOf(), 5)).toBe(false);
    await game.act({ type: 'SPEECH_SKIP', seat: 5, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_HUNTER_SHOOT');
    expect(canSeeTruth(game.stateOf(), 5)).toBe(false);

    // 5 号开枪带走 2 号（第 1 天），同日补位与 3 号自曝均应为第 1 天
    await game.act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('DAY_SPEECH');
    expect(canSeeTruth(game.stateOf(), 5)).toBe(true);
    await game.appendDegraded(6, 'DAY_SPEECH', 'public');
    await game.act({ type: 'SELF_EXPOSE', seat: 3, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_WOLF_CHAT');

    // 第二夜：仅剩 8 号狼，夜间补位后刀 7 号并天亮公布（普通夜死，第 2 天）
    await game.appendDegraded(8, 'NIGHT_WOLF_CHAT', 'wolves');
    await game.act({ type: 'WOLF_READY', seat: 8, ts: game.nextTs() });
    await game.act({ type: 'WOLF_VOTE', seat: 8, target: 7, ts: game.nextTs() });
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 8, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });

    const state = game.stateOf();
    const record = game.recordOf();
    expect(state.phase).toBe('DAY_SPEECH');
    expect(state.day).toBe(2);

    const beforeEvents = JSON.stringify(record.events);
    const truth = TruthViewSchema.parse(buildTruth(state, record.events));
    expect(JSON.stringify(record.events)).toBe(beforeEvents);

    // 校验返回副本不影响原事件流
    truth.wolfVotes[0]?.votes.push({ seat: 9, target: 1 });
    expect(JSON.stringify(record.events)).toBe(beforeEvents);

    const fresh = TruthViewSchema.parse(buildTruth(state, record.events));
    expect(fresh.deaths).toEqual([
      { seat: 5, day: 1, cause: 'wolf' },
      { seat: 2, day: 1, cause: 'shoot' },
      { seat: 3, day: 1, cause: 'self-expose' },
      { seat: 7, day: 2, cause: 'wolf' },
    ]);
    expect(fresh.degraded).toEqual([
      { seat: 6, day: 1 },
      { seat: 8, day: 2 },
    ]);
    expect(fresh.wolfVotes.map((round) => round.day)).toEqual([1, 2]);

    // 逐条核对引擎 applyEvent 的真实 state.day
    expect(fresh.deaths.map((death) => death.day)).toEqual(
      engineDaysFor(record.events, 'PLAYER_DIED'),
    );
    expect((fresh.degraded ?? []).map((entry) => entry.day)).toEqual(
      engineDaysFor(record.events, 'DEGRADED'),
    );
    expect(fresh.wolfVotes.map((round) => round.day)).toEqual(
      engineDaysFor(record.events, 'WOLF_VOTE_REVEALED'),
    );

    // 只读接口与授权口径不变
    const app = buildApp({ store: game.store, bus: new StreamBus() });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/games/${record.gameId}/truth`,
        headers: { cookie: `session=${game.session.id}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(fresh);
      expect(JSON.stringify((await game.registry.getGame(record.gameId))?.events)).toBe(
        beforeEvents,
      );
    } finally {
      await app.close();
    }
  });

  it('首日猎人未开枪后，同日补位与后续自曝仍为第 1 天', async () => {
    const game = await createRealEngineTable(5);
    const wolves = [2, 3, 8] as const;

    for (const seat of wolves) await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    for (const seat of wolves) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 5, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });

    await game.skipElection(false);
    await game.act({ type: 'SPEECH_SKIP', seat: 5, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_HUNTER_SHOOT');

    // 5 号放弃开枪，不产生枪杀死亡，回到第 1 天 DAY_SPEECH
    await game.act({ type: 'HUNTER_SHOOT', seat: 5, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('DAY_SPEECH');
    expect(game.stateOf().day).toBe(1);

    await game.appendDegraded(6, 'DAY_SPEECH', 'public');
    await game.act({ type: 'SELF_EXPOSE', seat: 3, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_WOLF_CHAT');
    expect(game.stateOf().day).toBe(2);

    const record = game.recordOf();
    const beforeEvents = JSON.stringify(record.events);
    const truth = TruthViewSchema.parse(buildTruth(game.stateOf(), record.events));
    expect(JSON.stringify(record.events)).toBe(beforeEvents);

    expect(truth.deaths).toEqual([
      { seat: 5, day: 1, cause: 'wolf' },
      { seat: 3, day: 1, cause: 'self-expose' },
    ]);
    expect(truth.degraded).toEqual([{ seat: 6, day: 1 }]);
    expect(truth.seats.find((seat) => seat.seat === 5)?.actions).toContain('没有开枪');
    expect(truth.deaths.map((death) => death.day)).toEqual(
      engineDaysFor(record.events, 'PLAYER_DIED'),
    );
    expect((truth.degraded ?? []).map((entry) => entry.day)).toEqual(
      engineDaysFor(record.events, 'DEGRADED'),
    );
  });

  it('第二夜重投与第三夜狼票日次为 1、2、2、3，普通夜死与补位一致', async () => {
    const game = await createRealEngineTable(6);
    const wolves = [2, 3, 8] as const;

    // 第一夜：三狼刀 6 号村民（首夜无开枪），全员不上警并跳过遗言
    for (const seat of wolves) await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    for (const seat of wolves) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 6, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    await game.skipElection(true);
    expect(game.stateOf().phase).toBe('DAY_SPEECH');

    // 第 1 天全员过麦并弃权 → 进入第 2 夜
    await game.passDayToNight();
    expect(game.stateOf().day).toBe(2);

    // 第二夜：三狼分投 1、4、7 平票进入 NIGHT_WOLF_RUNOFF，同夜补位后全投 7 号
    for (const seat of wolves) await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    await game.act({ type: 'WOLF_VOTE', seat: 2, target: 1, ts: game.nextTs() });
    await game.act({ type: 'WOLF_VOTE', seat: 3, target: 4, ts: game.nextTs() });
    await game.act({ type: 'WOLF_VOTE', seat: 8, target: 7, ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_WOLF_RUNOFF');
    await game.appendDegraded(2, 'NIGHT_WOLF_RUNOFF', 'wolves');
    for (const seat of wolves) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 7, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 3, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('DAY_SPEECH');
    expect(game.stateOf().day).toBe(2);

    // 第 2 天全员过麦并弃权 → 进入第 3 夜
    await game.passDayToNight();
    expect(game.stateOf().day).toBe(3);

    // 第三夜：三狼刀 5 号猎人（普通夜死，尚未发出第 3 天 DAY_STARTED 即应记为第 3 天）
    for (const seat of wolves) await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    for (const seat of wolves) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 5, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 8, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('NIGHT_HUNTER_SHOOT');
    expect(game.stateOf().day).toBe(3);

    const record = game.recordOf();
    const beforeEvents = JSON.stringify(record.events);
    const truth = TruthViewSchema.parse(buildTruth(game.stateOf(), record.events));
    expect(JSON.stringify(record.events)).toBe(beforeEvents);

    expect(truth.wolfVotes.map((round) => round.day)).toEqual([1, 2, 2, 3]);
    expect(truth.wolfVotes[1]?.tied).toEqual([1, 4, 7]);
    expect(truth.wolfVotes[2]?.tied).toBeUndefined();
    expect(truth.deaths).toEqual([
      { seat: 6, day: 1, cause: 'wolf' },
      { seat: 7, day: 2, cause: 'wolf' },
      { seat: 5, day: 3, cause: 'wolf' },
    ]);
    expect(truth.degraded).toEqual([{ seat: 2, day: 2 }]);
    expect(truth.wolfVotes.map((round) => round.day)).toEqual(
      engineDaysFor(record.events, 'WOLF_VOTE_REVEALED'),
    );
    expect(truth.deaths.map((death) => death.day)).toEqual(
      engineDaysFor(record.events, 'PLAYER_DIED'),
    );
    expect((truth.degraded ?? []).map((entry) => entry.day)).toEqual(
      engineDaysFor(record.events, 'DEGRADED'),
    );
    await game.act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts: game.nextTs() });
    const afterShot = TruthViewSchema.parse(buildTruth(game.stateOf(), game.recordOf().events));
    expect(afterShot.deaths.find((entry) => entry.seat === 2)).toEqual({
      seat: 2,
      day: 3,
      night: true,
      cause: 'shoot',
    });
  });
});

describe('CR-032 · 遗言转夜补位原日次与真相系统记录署名', () => {
  const phrase = '我先过。';
  const seatActions = (truth: ReturnType<typeof buildTruth>, seatId: SeatId) =>
    truth.seats.find((seat) => seat.seat === seatId)?.actions;

  async function runToDay1ExileLastWords(playerSeat: SeatId = 6, firstNightText = phrase) {
    const game = await createRealEngineTable(playerSeat);
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    }
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 6, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    await game.skipElection(false);
    expect(game.stateOf().phase).toBe('DAY_LAST_WORDS');
    // 6 号首夜真实遗言（同文或带伪系统标签）保留为本人原话
    await game.act(
      { type: 'SPEECH', seat: 6, text: firstNightText, ts: game.nextTs() },
      { speechSource: 'speaker' },
    );
    expect(game.stateOf().phase).toBe('DAY_SPEECH');
    for (let guard = 0; guard < 20 && game.stateOf().phase === 'DAY_SPEECH'; guard += 1) {
      const speaker = currentSpeaker(game.stateOf());
      if (speaker === undefined) break;
      await game.act({ type: 'SPEECH_SKIP', seat: speaker, ts: game.nextTs() });
    }
    expect(game.stateOf().phase).toBe('DAY_VOTE');
    for (let guard = 0; guard < 20 && game.stateOf().phase === 'DAY_VOTE'; guard += 1) {
      const voter = pendingVoters(game.stateOf())[0];
      if (voter === undefined) break;
      await game.act({
        type: 'VOTE',
        seat: voter,
        target: voter === 7 ? 'abstain' : 7,
        ts: game.nextTs(),
      });
    }
    expect(game.stateOf().phase).toBe('DAY_LAST_WORDS');
    expect(game.stateOf().day).toBe(1);
    return game;
  }

  it.each(['explicit', 'legacy'] as const)(
    '放逐遗言转夜后补位按已核实原序号回到第 1 天，不署玩家名，且保持原权限与原事件不变（%s）',
    async (mode) => {
      const game = await runToDay1ExileLastWords(6, `【系统代发】${phrase}`);
      const exileEvents = await game.act(
        { type: 'SPEECH', seat: 7, text: phrase, ts: game.nextTs() },
        mode === 'explicit' ? { speechSource: 'system' } : undefined,
      );
      const exileSeq = exileEvents.find((event) => event.type === 'LAST_WORDS')?.seq;
      expect(exileSeq).toBeDefined();
      expect(game.stateOf().phase).toBe('NIGHT_WOLF_CHAT');
      expect(game.stateOf().day).toBe(2);

      // 放逐遗言在转入第 2 夜后追加 DEGRADED；再追加一条真正的第 2 夜狼聊补位作对照。
      await game.appendDegraded(7, 'DAY_LAST_WORDS', 'public', {
        fallbackText: phrase,
        ...(mode === 'explicit' && exileSeq !== undefined ? { speechSeq: exileSeq } : {}),
      });
      await game.appendDegraded(8, 'NIGHT_WOLF_CHAT', 'wolves');

      const record = game.recordOf();
      const beforeEvents = JSON.stringify(record.events);
      const truth = TruthViewSchema.parse(buildTruth(game.stateOf(), record.events));
      expect(JSON.stringify(record.events)).toBe(beforeEvents);

      expect(truth.degraded).toEqual([
        { seat: 7, day: 1 },
        { seat: 8, day: 2 },
      ]);
      expect(seatActions(truth, 6)).toContain(`遗言：【系统代发】${phrase}`);
      expect(seatActions(truth, 7)).not.toContain(`遗言：${phrase}`);
      expect(truth.speechRecords).toEqual([
        {
          seq: exileSeq,
          seat: 7,
          day: 1,
          kind: 'last-words',
          source: 'system',
          text: phrase,
        },
      ]);

      // 已出局的 6 号通过 HTTP 拿到一致真相，存活玩家仍 403 TRUTH_LOCKED
      const app = buildApp({ store: game.store, bus: new StreamBus() });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/games/${record.gameId}/truth`,
          headers: { cookie: `session=${game.session.id}` },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(truth);
      } finally {
        await app.close();
      }

      const aliveGame = await runToDay1ExileLastWords(9);
      await aliveGame.act(
        { type: 'SPEECH', seat: 7, text: phrase, ts: aliveGame.nextTs() },
        { speechSource: 'system' },
      );
      expect(canSeeTruth(aliveGame.stateOf(), 9)).toBe(false);
    },
  );

  it('缺失或冲突的遗言补位不误回第 1 天，旧记录标存疑且不署玩家名；明确原话不受错引影响', async () => {
    // 1. 旧式遗言 + 冲突文本 DEGRADED → 遗言标存疑、不入席位动作，DEGRADED 因未核实不回第 1 天
    const conflict = await runToDay1ExileLastWords(6);
    const conflictEvents = await conflict.act({
      type: 'SPEECH',
      seat: 7,
      text: phrase,
      ts: conflict.nextTs(),
    });
    const conflictSeq = conflictEvents.find((event) => event.type === 'LAST_WORDS')?.seq;
    expect(conflict.stateOf().day).toBe(2);
    await conflict.appendDegraded(7, 'DAY_LAST_WORDS', 'public', { fallbackText: '冲突短句' });

    const conflictTruth = TruthViewSchema.parse(
      buildTruth(conflict.stateOf(), conflict.recordOf().events),
    );
    expect(conflictTruth.degraded).toEqual([{ seat: 7, day: 2 }]);
    expect(seatActions(conflictTruth, 7)).not.toContain(`遗言：${phrase}`);
    expect(conflictTruth.speechRecords).toEqual([
      {
        seq: conflictSeq,
        seat: 7,
        day: 1,
        kind: 'last-words',
        source: 'uncertain',
        text: phrase,
      },
    ]);

    // 2. 明确 speaker 原话 + 冲突 DEGRADED 错指该序号 → 原话保留在席位动作，补位不回第 1 天
    const speakerGame = await runToDay1ExileLastWords(6);
    const realEvents = await speakerGame.act(
      { type: 'SPEECH', seat: 7, text: phrase, ts: speakerGame.nextTs() },
      { speechSource: 'speaker' },
    );
    const realSeq = realEvents.find((event) => event.type === 'LAST_WORDS')?.seq;
    await speakerGame.appendDegraded(7, 'DAY_LAST_WORDS', 'public', {
      fallbackText: phrase,
      ...(realSeq === undefined ? {} : { speechSeq: realSeq }),
    });
    const speakerTruth = TruthViewSchema.parse(
      buildTruth(speakerGame.stateOf(), speakerGame.recordOf().events),
    );
    expect(speakerTruth.degraded).toEqual([{ seat: 7, day: 2 }]);
    expect(seatActions(speakerTruth, 7)).toContain(`遗言：${phrase}`);
    expect(speakerTruth.speechRecords).toBeUndefined();
  });

  it('跨轮对照：第 1 天真实遗言保留，第 2 天放逐遗言转第 3 夜后按原序号回第 2 天', async () => {
    const game = await runToDay1ExileLastWords(6);
    // 第 1 天 7 号真实遗言（同文）进入第 2 夜
    await game.act(
      { type: 'SPEECH', seat: 7, text: phrase, ts: game.nextTs() },
      { speechSource: 'speaker' },
    );
    expect(game.stateOf().phase).toBe('NIGHT_WOLF_CHAT');
    expect(game.stateOf().day).toBe(2);

    // 第 2 夜刀 1 号预言家（避免清空村民提前终局）
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    }
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 1, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 3, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('DAY_SPEECH');
    expect(game.stateOf().day).toBe(2);

    // 第 2 天放逐 4 号女巫，4 号遗言系统代发后进入第 3 夜
    for (let guard = 0; guard < 20 && game.stateOf().phase === 'DAY_SPEECH'; guard += 1) {
      const speaker = currentSpeaker(game.stateOf());
      if (speaker === undefined) break;
      await game.act({ type: 'SPEECH_SKIP', seat: speaker, ts: game.nextTs() });
    }
    for (let guard = 0; guard < 20 && game.stateOf().phase === 'DAY_VOTE'; guard += 1) {
      const voter = pendingVoters(game.stateOf())[0];
      if (voter === undefined) break;
      await game.act({
        type: 'VOTE',
        seat: voter,
        target: voter === 4 ? 'abstain' : 4,
        ts: game.nextTs(),
      });
    }
    expect(game.stateOf().phase).toBe('DAY_LAST_WORDS');
    const day2Events = await game.act(
      { type: 'SPEECH', seat: 4, text: phrase, ts: game.nextTs() },
      { speechSource: 'system' },
    );
    const day2Seq = day2Events.find((event) => event.type === 'LAST_WORDS')?.seq;
    expect(game.stateOf().phase).toBe('NIGHT_WOLF_CHAT');
    expect(game.stateOf().day).toBe(3);

    await game.appendDegraded(4, 'DAY_LAST_WORDS', 'public', {
      fallbackText: phrase,
      ...(day2Seq === undefined ? {} : { speechSeq: day2Seq }),
    });

    const truth = TruthViewSchema.parse(buildTruth(game.stateOf(), game.recordOf().events));
    expect(truth.degraded).toEqual([{ seat: 4, day: 2 }]);
    expect(seatActions(truth, 6)).toContain(`遗言：${phrase}`);
    expect(seatActions(truth, 7)).toContain(`遗言：${phrase}`);
    expect(seatActions(truth, 4)).not.toContain(`遗言：${phrase}`);
    expect(truth.speechRecords).toEqual([
      {
        seq: day2Seq,
        seat: 4,
        day: 2,
        kind: 'last-words',
        source: 'system',
        text: phrase,
      },
    ]);
  });

  it('竞选发言对照：原话、脚本、主动跳过、系统代发与存疑各归其位', async () => {
    const game = await createRealEngineTable(6);
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_READY', seat, ts: game.nextTs() });
    }
    for (const seat of [2, 3, 8] as const) {
      await game.act({ type: 'WOLF_VOTE', seat, target: 6, ts: game.nextTs() });
    }
    await game.act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: game.nextTs() });
    await game.act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: game.nextTs() });
    expect(game.stateOf().phase).toBe('DAY_SHERIFF_SIGNUP');

    const runners = new Set<SeatId>([2, 3, 4, 5, 7]);
    for (let guard = 0; guard < 12 && game.stateOf().phase === 'DAY_SHERIFF_SIGNUP'; guard += 1) {
      const seat = pendingSignups(game.stateOf())[0];
      if (seat === undefined) break;
      await game.act({ type: 'SHERIFF_SIGNUP', seat, run: runners.has(seat), ts: game.nextTs() });
    }
    expect(game.stateOf().phase).toBe('DAY_SHERIFF_SPEECH');

    // 2 号明确原话，3 号脚本/无显式来源，4 号主动跳过，5 号系统代发，7 号冲突存疑
    await game.act(
      { type: 'SPEECH', seat: 2, text: phrase, ts: game.nextTs() },
      { speechSource: 'speaker' },
    );
    await game.act({ type: 'SPEECH', seat: 3, text: phrase, ts: game.nextTs() });
    await game.act({ type: 'SPEECH_SKIP', seat: 4, ts: game.nextTs() });
    const sysEvents = await game.act(
      { type: 'SPEECH', seat: 5, text: phrase, ts: game.nextTs() },
      { speechSource: 'system' },
    );
    const sysSeq = sysEvents.find((event) => event.type === 'SHERIFF_SPEECH')?.seq;
    await game.appendDegraded(5, 'DAY_SHERIFF_SPEECH', 'public', {
      fallbackText: phrase,
      ...(sysSeq === undefined ? {} : { speechSeq: sysSeq }),
    });
    const uncEvents = await game.act({ type: 'SPEECH', seat: 7, text: phrase, ts: game.nextTs() });
    const uncSeq = uncEvents.find((event) => event.type === 'SHERIFF_SPEECH')?.seq;
    expect(game.stateOf().phase).toBe('DAY_SHERIFF_WITHDRAW');
    await game.appendDegraded(7, 'DAY_SHERIFF_SPEECH', 'public', { fallbackText: '不匹配文本' });

    // 全部退水以结束竞选、落地首夜死讯，验证 6 号已出局可看真相
    for (let guard = 0; guard < 10 && game.stateOf().phase === 'DAY_SHERIFF_WITHDRAW'; guard += 1) {
      const seat = pendingWithdrawals(game.stateOf())[0];
      if (seat === undefined) break;
      await game.act({ type: 'SHERIFF_WITHDRAW', seat, withdraw: true, ts: game.nextTs() });
    }

    const truth = TruthViewSchema.parse(buildTruth(game.stateOf(), game.recordOf().events));
    expect(seatActions(truth, 2)).toContain(`竞选发言：${phrase}`);
    expect(seatActions(truth, 3)).toContain(`竞选发言：${phrase}`);
    expect(seatActions(truth, 4)).toContain('跳过竞选发言');
    expect(seatActions(truth, 5)).not.toContain(`竞选发言：${phrase}`);
    expect(seatActions(truth, 7)).not.toContain(`竞选发言：${phrase}`);
    expect(truth.speechRecords).toEqual([
      {
        seq: sysSeq,
        seat: 5,
        day: 1,
        kind: 'sheriff-speech',
        source: 'system',
        text: phrase,
      },
      {
        seq: uncSeq,
        seat: 7,
        day: 1,
        kind: 'sheriff-speech',
        source: 'uncertain',
        text: phrase,
      },
    ]);
    expect(truth.degraded).toEqual([
      { seat: 5, day: 1 },
      { seat: 7, day: 1 },
    ]);
  });
});
