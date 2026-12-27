import { expect, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { replay } from '@engine/replay';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { degradationStateFor } from '@server/ai/decision-outcome';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { callsOf } from '@server/llm/usage';
import { project } from '@server/project';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { committedMessages } from '@server/stream/committed';

import {
  hangingModelAgent,
  type FinalFaultPoint,
  type WolfFinalHarness,
} from './wolf-final-fixture';

export type ReadyReentryFault = Extract<
  FinalFaultPoint,
  'continuous' | 'before-record-outcome' | 'after-append-degraded'
>;

export const FIXED_START = Date.UTC(2026, 11, 27, 1, 0, 0);
export const QUIET_WAIT_MS = 15_000;
export const MODEL_TIMEOUT_MS = 4_000;
export const WOLF_CHAT_MS = 40_000;
export const RESUME_AFTER_MS = 1;

export const PLAYER_SEAT: SeatId = 1;
export const ACTOR_SEAT: SeatId = 4;
export const NON_WOLF_SEAT: SeatId = 2;

export const OPENING_SPEECH = '先刀五';
export const OPENING_REASON = '首夜开场';
export const FIRST_PLAYER_CHAT = '先看五号';
export const FOLLOWUP_SPEECH = '同意看五';
export const FOLLOWUP_REASON = '回应一号';
export const SECOND_PLAYER_CHAT = '改看九号';
export const REDISCUSS_SPEECH = '改刀九';
export const REDISCUSS_REASON = '按新消息改议';
export const FORBIDDEN_SPEECH = '违规改刀九';
export const FORBIDDEN_REASON = '不应出现的新刀口';

const WOLF_SECRET_PATTERN =
  /先刀五|先看五号|同意看五|改看九号|改刀九|违规改刀九|不应出现的新刀口|DEGRADED/;

function injectReadyFaultOnce(
  registry: GameRegistry,
  fault: ReadyReentryFault,
  stop: Error,
  onCrash: () => void,
) {
  if (fault === 'after-append-degraded') {
    const original = registry.appendEvents.bind(registry);
    const spy = vi.spyOn(registry, 'appendEvents').mockImplementation(async (...args) => {
      const matched = args[1].some(
        (event) =>
          event.type === 'DEGRADED' &&
          (event.payload as GameEventMap['DEGRADED']).seat === ACTOR_SEAT &&
          (event.payload as GameEventMap['DEGRADED']).phase === 'NIGHT_WOLF_CHAT',
      );
      if (!matched) return original(...args);
      spy.mockRestore();
      onCrash();
      await original(...args);
      throw stop;
    });
    return;
  }
  if (fault === 'before-record-outcome') {
    const original = registry.recordDecisionOutcome.bind(registry);
    const spy = vi.spyOn(registry, 'recordDecisionOutcome').mockImplementation(async (...args) => {
      const entry = args[1];
      if (
        entry.seat !== ACTOR_SEAT ||
        entry.phase !== 'NIGHT_WOLF_CHAT' ||
        entry.status !== 'degraded'
      ) {
        return original(...args);
      }
      spy.mockRestore();
      onCrash();
      throw stop;
    });
  }
}

/** 种子 3 狼玩家 1 离线回归夹具：复用 hangingModelAgent，按故障点只抛一次。 */
export async function createWolfReadyReentryHarness(
  fault: ReadyReentryFault,
): Promise<WolfFinalHarness> {
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(WOLF_CHAT_MS));
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const stop = new Error(`狼玩家先准备重入中断:${fault}`);
  let crashed = false;
  let resumed = false;
  let hungCount = 0;

  const loop = new GameLoop({
    registry,
    channels,
    maxSteps: 1,
    makeDecider: (id, _aiMode, mode) =>
      hangingModelAgent(
        id,
        ({ ctx, instruction }) => {
          const seat = ctx.self.seat;
          const wolfChats = ctx.privateEvents
            .filter((event) => event.type === 'WOLF_CHAT_POSTED')
            .map((event) => event.payload as GameEventMap['WOLF_CHAT_POSTED']);
          const hasFirstPlayerChat = wolfChats.some(
            (chat) => chat.seat === PLAYER_SEAT && chat.text === FIRST_PLAYER_CHAT,
          );
          const hasSecondPlayerChat = wolfChats.some(
            (chat) => chat.seat === PLAYER_SEAT && chat.text === SECOND_PLAYER_CHAT,
          );

          if (seat !== ACTOR_SEAT) {
            return instruction === undefined
              ? { action: 'ready', reason: hasSecondPlayerChat ? '收到新提议' : '暂不发言' }
              : { action: 'ready', reason: `${seat}号最终准备` };
          }
          if (hasSecondPlayerChat) {
            return instruction === undefined
              ? { action: 'chat', speech: REDISCUSS_SPEECH, reason: REDISCUSS_REASON }
              : { action: 'ready', reason: '重议后准备' };
          }
          if (resumed || hungCount > 0) {
            return { action: 'chat', speech: FORBIDDEN_SPEECH, reason: FORBIDDEN_REASON };
          }
          if (instruction === undefined) {
            return hasFirstPlayerChat
              ? { action: 'chat', speech: FOLLOWUP_SPEECH, reason: FOLLOWUP_REASON }
              : { action: 'chat', speech: OPENING_SPEECH, reason: OPENING_REASON };
          }
          hungCount += 1;
          return { hang: true };
        },
        mode,
      ),
  });

  const app = buildApp({ store, bus, channels, loop, logger: false });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  injectReadyFaultOnce(registry, fault, stop, () => {
    crashed = true;
  });

  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { seed: 3, mode: 'slaughter-side', aiMode: 'model', playerSeat: PLAYER_SEAT },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<{ gameId: string }>();
  const headers = { cookie: String(created.headers['set-cookie']).split(';')[0] ?? '' };
  const url = `/api/games/${gameId}`;

  const getRecord = async (): Promise<GameRecord> => {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('对局丢失');
    return record;
  };

  return {
    app,
    registry,
    gameId,
    stop,
    getRecord,
    crashed: () => crashed,
    hungCount: () => hungCount,
    isRunning: () => loop.isRunning(gameId),
    markResumed: () => {
      resumed = true;
    },
    loopErrors: () => errorSpy.mock.calls.filter((call) => call[0] === '[game-loop] 推进失败'),
    async markTurnReady() {
      const res = await app.inject({
        method: 'POST',
        url: `${url}/turn`,
        headers,
        payload: { status: 'ready' },
      });
      expect(res.statusCode).toBe(200);
    },
    async play() {
      const res = await app.inject({ method: 'POST', url: `${url}/play`, headers });
      expect(res.statusCode).toBe(202);
      await vi.advanceTimersByTimeAsync(0);
    },
    async postAction(action: Record<string, unknown>) {
      const current = await getRecord();
      const res = await app.inject({
        method: 'POST',
        url: `${url}/actions`,
        headers,
        payload: { expectedVersion: registry.stateOf(current).seq, action },
      });
      expect(res.statusCode).toBe(200);
      await vi.advanceTimersByTimeAsync(0);
    },
    async getView() {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(200);
      return res.json<{ version: number; view: ProjectedContext }>();
    },
  };
}

/** 狼玩家 1 发消息 -> 等 15 秒触发 4 号最终请求 -> 推进 4 秒触发超时。 */
export async function runToQuietTimeout(h: WolfFinalHarness) {
  await h.markTurnReady();
  await h.play();
  await h.postAction({
    type: 'WOLF_CHAT',
    seat: PLAYER_SEAT,
    text: FIRST_PLAYER_CHAT,
    ts: Date.now(),
  });
  expect(callsOf(h.gameId).map((c) => c.seat)).toEqual([4, 8, 4, 8]);
  expect(h.hungCount()).toBe(0);
  expect(h.isRunning()).toBe(true);

  await vi.advanceTimersByTimeAsync(QUIET_WAIT_MS);
  expect(h.hungCount()).toBe(1);
  expect(h.isRunning()).toBe(true);

  await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS);
  const timeoutStart = FIXED_START + QUIET_WAIT_MS;
  return { timeoutStart, timeoutAt: timeoutStart + MODEL_TIMEOUT_MS };
}

/** 核验狼视角授权提示、流式补偿、非狼隐私隔离与复盘快照。 */
export async function assertAuthorizedFaultViews(
  h: WolfFinalHarness,
  record: GameRecord,
  input: { faultSeq: number | undefined; totalCalls: number },
) {
  const { faultSeq, totalCalls } = input;
  const state = h.registry.stateOf(record);
  expect(replay(record.events as never)).toEqual(state);
  const faultPayload = { seat: ACTOR_SEAT, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' };

  const { version, view } = await h.getView();
  expect(version).toBe(state.seq);
  expect(view.privateEvents.filter((e) => e.type === 'DEGRADED')).toMatchObject([
    { seq: faultSeq, visibleTo: 'wolves', payload: faultPayload },
  ]);

  const streamDegraded = committedMessages(record, state).filter((m) => m.type === 'degraded');
  expect(streamDegraded).toMatchObject([{ id: faultSeq, ...faultPayload, consecutive: 1 }]);
  expect(degradationStateFor(record, PLAYER_SEAT, state)).toEqual({
    consecutive: 0,
    total: 1,
    warned: false,
  });

  const notices = fallbackNotices(view, buildEventTimes(view), null);
  expect(notices).toHaveLength(1);
  expect(notices[0]?.summary).toContain(`${ACTOR_SEAT} 号`);
  expect(notices[0]?.summary).toContain('等待超时');
  expect(notices[0]?.detail).toMatch(/^第 1 夜 · .*等待超时/);

  const nonWolfView = project({
    state,
    events: record.events,
    observer: NON_WOLF_SEAT,
    pending: null,
  });
  expect(fallbackNotices(nonWolfView, buildEventTimes(nonWolfView), null)).toEqual([]);
  expect(JSON.stringify(nonWolfView)).not.toMatch(WOLF_SECRET_PATTERN);

  const snapshot = buildReplaySnapshot(state, record.events, {
    gameId: h.gameId,
    seed: 3,
    finishedAt: Date.now(),
    aiMode: 'model',
    playerSeat: PLAYER_SEAT,
  });
  expect(snapshot.degraded).toEqual([faultSeq]);
  expect(snapshot.usage?.calls).toBe(totalCalls);
  expect(JSON.stringify(snapshot)).not.toMatch(/违规改刀九|不应出现的新刀口/);
  const timelineFault = snapshot.timeline.find((entry) => entry.seq === faultSeq);
  expect(timelineFault?.degradation).toMatchObject({
    ...faultPayload,
    action: 'action',
    reasonLabel: '等待超时',
  });
}
