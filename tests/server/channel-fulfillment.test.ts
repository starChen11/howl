import { describe, expect, it } from 'vitest';

import type { PlayerInput } from '@shared/channels';
import type { GameRecord, SessionRecord } from '@server/store/game-registry';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import {
  nextSheriffSpeaker,
  pendingSheriffVoters,
  pendingSignups,
  pendingWithdrawals,
  sheriffOrderOptions,
} from '@engine/phases/sheriff';
import { skipLastWordsInRegistry } from '../helpers/sheriff';

/**
 * RFC-011 AC-9 / C-276：`POST /actions` 被引擎接受后，必须兑现挂起的输入通道。
 *
 * Round 11 的 M-R11-1 / M-R11-2 证明这七条路径（WOLF_CHAT / WOLF_READY /
 * SHERIFF_SIGNUP / SHERIFF_WITHDRAW / SHERIFF_VOTE / BADGE_TRANSFER /
 * SHERIFF_ORDER）删掉各自的 `channels.submit` 后全量仍绿。这里逐条走真实
 * `buildApp` + `POST /actions` + 挂起 `input.read` 的 Promise 兑现。
 */

interface Harness {
  app: ReturnType<typeof buildApp>;
  channels: ChannelRegistry;
  registry: GameRegistry;
  session: SessionRecord;
  record: GameRecord;
}

async function setup(seed: number, playerSeat: number): Promise<Harness> {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const app = buildApp({ store, bus, channels });
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const record = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed,
    playerSeat: playerSeat as never,
  });
  return { app, channels, registry, session, record };
}

async function act(
  registry: GameRegistry,
  session: SessionRecord,
  current: GameRecord,
  action: Record<string, unknown>,
): Promise<GameRecord> {
  const state = registry.stateOf(current);
  const result = await registry.submit(session, current, action as never, state.seq);
  if (!result.ok) throw new Error(`提交 ${String(action.type)} 失败：${result.code}`);
  return result.record;
}

/** 首夜：狼聊 → 准备 → 刀/查/药，停在上警（`DAY_SHERIFF_SIGNUP`）。 */
async function nightToElection(h: Harness, killTarget: number): Promise<GameRecord> {
  let current = h.record;
  for (let guard = 0; guard < 20; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) =>
        seat.alive &&
        seat.role === 'wolf' &&
        !(state.wolfChat ?? []).some((entry) => entry.seat === seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'WOLF_CHAT',
      ts: 1,
      seat: wolf,
      text: '',
    });
  }
  for (let guard = 0; guard < 12; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'NIGHT_WOLF_CHAT') break;
    const wolf = state.seats.find(
      (seat) => seat.alive && seat.role === 'wolf' && !(state.wolfReady ?? []).includes(seat.seat),
    )?.seat;
    if (wolf === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'WOLF_READY',
      ts: 1,
      seat: wolf,
    });
  }
  const nightState = h.registry.stateOf(current);
  current = await act(h.registry, h.session, current, {
    type: 'WOLF_KILL',
    ts: 1,
    seat: nightState.seats.find((seat) => seat.role === 'wolf')?.seat,
    target: killTarget,
  });
  current = await act(h.registry, h.session, current, {
    type: 'SEER_CHECK',
    ts: 1,
    seat: h.registry.stateOf(current).seats.find((seat) => seat.role === 'seer')?.seat,
    target: killTarget === 1 ? 2 : 1,
  });
  current = await act(h.registry, h.session, current, {
    type: 'WITCH_ACT',
    ts: 1,
    seat: h.registry.stateOf(current).seats.find((seat) => seat.role === 'witch')?.seat,
    potion: 'none',
  });
  expect(h.registry.stateOf(current).phase).toBe('DAY_SHERIFF_SIGNUP');
  return current;
}

async function signupAll(
  h: Harness,
  initial: GameRecord,
  candidates: readonly number[],
): Promise<GameRecord> {
  let current = initial;
  const wanted = new Set(candidates);
  for (let guard = 0; guard < 20; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'DAY_SHERIFF_SIGNUP') break;
    const seat = pendingSignups(state)[0];
    if (seat === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'SHERIFF_SIGNUP',
      ts: 1,
      seat,
      run: wanted.has(seat),
    });
  }
  return current;
}

async function allCandidatesSpeak(h: Harness, initial: GameRecord): Promise<GameRecord> {
  let current = initial;
  for (let guard = 0; guard < 20; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'DAY_SHERIFF_SPEECH' && state.phase !== 'DAY_SHERIFF_PK') break;
    const seat = nextSheriffSpeaker(state);
    if (seat === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'SPEECH',
      ts: 1,
      seat,
      text: `${seat} 号竞选发言`,
    });
  }
  return current;
}

async function allWithdraw(h: Harness, initial: GameRecord): Promise<GameRecord> {
  let current = initial;
  for (let guard = 0; guard < 20; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'DAY_SHERIFF_WITHDRAW') break;
    const seat = pendingWithdrawals(state)[0];
    if (seat === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'SHERIFF_WITHDRAW',
      ts: 1,
      seat,
      withdraw: false,
    });
  }
  return current;
}

async function castSheriffVotes(h: Harness, initial: GameRecord): Promise<GameRecord> {
  let current = initial;
  for (let guard = 0; guard < 20; guard += 1) {
    const state = h.registry.stateOf(current);
    if (state.phase !== 'DAY_SHERIFF_VOTE' && state.phase !== 'DAY_SHERIFF_RUNOFF') break;
    const seat = pendingSheriffVoters(state)[0];
    if (seat === undefined) break;
    current = await act(h.registry, h.session, current, {
      type: 'SHERIFF_VOTE',
      ts: 1,
      seat,
      target: 1,
    });
  }
  return current;
}

/**
 * 先挂起通道输入，再用真实 HTTP 提交动作：200、无 `REJECTED`、Promise 收到预期值。
 * 删掉路由里对应那条 `channels.submit` 时 Promise 只能等 2 秒超时返回 timeout → 断言红。
 */
async function expectChannelSubmit(
  h: Harness,
  current: GameRecord,
  action: Record<string, unknown>,
  expected: PlayerInput,
): Promise<void> {
  const pending = h.channels.forGame(current.gameId).input.read({
    seat: current.playerSeat as never,
    timeoutMs: 2_000,
    kind: 'action',
  });
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/games/${current.gameId}/actions`,
    headers: { cookie: `session=${h.session.id}` },
    payload: { action, expectedVersion: h.registry.stateOf(current).seq },
  });
  expect(res.statusCode).toBe(200);
  const events = res.json<{ events: { type: string }[] }>().events;
  expect(events.some((event) => event.type === 'REJECTED')).toBe(false);
  expect(await pending).toEqual(expected);
}

describe('C-276 · 七条新增输入兑现路径的路由级回归锁', () => {
  it('WOLF_CHAT：接受后挂起通道收到玩家原话', async () => {
    const h = await setup(3, 1);
    expect(h.registry.stateOf(h.record).phase).toBe('NIGHT_WOLF_CHAT');
    await expectChannelSubmit(
      h,
      h.record,
      { type: 'WOLF_CHAT', ts: 1, seat: 1, text: '今晚刀 2 号' },
      { kind: 'speak', text: '今晚刀 2 号' },
    );
  });

  it('WOLF_READY：接受后挂起通道被唤醒（空文本归一为 skip）', async () => {
    const h = await setup(3, 1);
    expect(h.registry.stateOf(h.record).phase).toBe('NIGHT_WOLF_CHAT');
    await expectChannelSubmit(
      h,
      h.record,
      { type: 'WOLF_READY', ts: 1, seat: 1 },
      { kind: 'skip' },
    );
  });

  it('SHERIFF_SIGNUP：接受后挂起通道收到 run', async () => {
    const h = await setup(15, 1);
    const current = await nightToElection(h, 3);
    await expectChannelSubmit(
      h,
      current,
      { type: 'SHERIFF_SIGNUP', ts: 1, seat: 1, run: true },
      { kind: 'speak', text: 'run' },
    );
  });

  it('SHERIFF_WITHDRAW：接受后挂起通道收到 stay', async () => {
    const h = await setup(15, 1);
    let current = await nightToElection(h, 3);
    current = await signupAll(h, current, [1, 2]);
    current = await allCandidatesSpeak(h, current);
    expect(h.registry.stateOf(current).phase).toBe('DAY_SHERIFF_WITHDRAW');
    await expectChannelSubmit(
      h,
      current,
      { type: 'SHERIFF_WITHDRAW', ts: 1, seat: 1, withdraw: false },
      { kind: 'speak', text: 'stay' },
    );
  });

  it('SHERIFF_VOTE：接受后挂起通道收到目标席位', async () => {
    const h = await setup(15, 1);
    let current = await nightToElection(h, 6);
    current = await signupAll(h, current, [2, 3]);
    current = await allCandidatesSpeak(h, current);
    current = await allWithdraw(h, current);
    expect(h.registry.stateOf(current).phase).toBe('DAY_SHERIFF_VOTE');
    await expectChannelSubmit(
      h,
      current,
      { type: 'SHERIFF_VOTE', ts: 1, seat: 1, target: 2 },
      { kind: 'speak', text: '2' },
    );
  });

  it('BADGE_TRANSFER：接受后挂起通道收到接任席位', async () => {
    const h = await setup(15, 1);
    let current = await nightToElection(h, 1);
    current = await signupAll(h, current, [1, 2]);
    current = await allCandidatesSpeak(h, current);
    current = await allWithdraw(h, current);
    current = await castSheriffVotes(h, current);
    current = await skipLastWordsInRegistry(h.registry, h.session, current);
    expect(h.registry.stateOf(current).phase).toBe('DAY_BADGE_TRANSFER');
    await expectChannelSubmit(
      h,
      current,
      { type: 'BADGE_TRANSFER', ts: 1, seat: 1, target: 2 },
      { kind: 'speak', text: '2' },
    );
  });

  it('SHERIFF_ORDER：接受后挂起通道收到 startSeat:direction', async () => {
    const h = await setup(15, 1);
    let current = await nightToElection(h, 3);
    current = await signupAll(h, current, [1, 2]);
    current = await allCandidatesSpeak(h, current);
    current = await allWithdraw(h, current);
    current = await castSheriffVotes(h, current);
    current = await skipLastWordsInRegistry(h.registry, h.session, current);
    const state = h.registry.stateOf(current);
    expect(state.phase).toBe('DAY_SHERIFF_ORDER');
    const option = sheriffOrderOptions(state)[0];
    if (option === undefined) throw new Error('没有可选发言顺序');
    await expectChannelSubmit(
      h,
      current,
      {
        type: 'SHERIFF_ORDER',
        ts: 1,
        seat: 1,
        startSeat: option.startSeat,
        direction: option.direction,
      },
      { kind: 'speak', text: `${option.startSeat}:${option.direction}` },
    );
  });

  it('被拒绝的动作不兑现挂起输入', async () => {
    const h = await setup(3, 1);
    let resolved: PlayerInput | undefined;
    const pending = h.channels
      .forGame(h.record.gameId)
      .input.read({ seat: 1 as never, timeoutMs: 2_000, kind: 'action' })
      .then((value) => {
        resolved = value;
        return value;
      });

    const bad = await h.app.inject({
      method: 'POST',
      url: `/api/games/${h.record.gameId}/actions`,
      headers: { cookie: `session=${h.session.id}` },
      payload: {
        action: { type: 'WOLF_CHAT', ts: 1, seat: 1, text: '   ' },
        expectedVersion: h.registry.stateOf(h.record).seq,
      },
    });
    expect(bad.statusCode).toBe(400);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(resolved).toBeUndefined();

    const good = await h.app.inject({
      method: 'POST',
      url: `/api/games/${h.record.gameId}/actions`,
      headers: { cookie: `session=${h.session.id}` },
      payload: {
        action: { type: 'WOLF_CHAT', ts: 1, seat: 1, text: '收尾' },
        expectedVersion: h.registry.stateOf(h.record).seq,
      },
    });
    expect(good.statusCode).toBe(200);
    expect(await pending).toEqual({ kind: 'speak', text: '收尾' });
  });
});
