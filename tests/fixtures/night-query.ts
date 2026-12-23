import { expect, onTestFinished } from 'vitest';

import type { Action } from '@shared/actions';
import type { CreateGameResponse } from '@shared/api';
import type { Phase, SeatId } from '@shared/domain';
import type { ProjectedContext } from '@shared/project';
import { step } from '@engine/step';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import type { PhaseTimer } from '@server/project/timer';
import { StreamBus } from '@server/stream/bus';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { sheriffSignupTrace, skipSheriffElection } from './sheriff';

const seed = 20_261_117;

/** 1 预言家，2、3、8 狼，4 女巫，5 猎人，6、7、9 村民。按事件截断至待查阶段。 */
function history(killTarget: 4 | 5 | 6) {
  const signup = sheriffSignupTrace({ seed, killTarget });
  const day = skipSheriffElection(signup.state);
  const events = [...signup.events, ...day.events];
  if (killTarget === 5) {
    expect(day.state.phase).toBe('NIGHT_HUNTER_SHOOT');
    return events;
  }

  let state = day.state;
  function act(action: Action) {
    const result = step(state, action);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    state = result.state;
    events.push(...result.events);
  }
  act({ type: 'SELF_EXPOSE', seat: 2, ts: 300 });
  act({ type: 'WOLF_READY', seat: 3, ts: 301 });
  act({ type: 'WOLF_READY', seat: 8, ts: 302 });
  if (killTarget === 4) {
    act({ type: 'WOLF_VOTE', seat: 3, target: 6, ts: 303 });
    act({ type: 'WOLF_VOTE', seat: 8, target: 6, ts: 304 });
    expect(state.phase).toBe('NIGHT_SEER');
    return events;
  }
  act({ type: 'WOLF_VOTE', seat: 3, target: 1, ts: 303 });
  act({ type: 'WOLF_VOTE', seat: 8, target: 5, ts: 304 });
  act({ type: 'WOLF_VOTE', seat: 3, target: 5, ts: 305 });
  act({ type: 'WOLF_VOTE', seat: 8, target: 5, ts: 306 });
  act({ type: 'SEER_CHECK', seat: 1, target: 7, ts: 307 });
  act({ type: 'WITCH_ACT', seat: 4, potion: 'poison', target: 7, ts: 308 });
  expect(state.phase).toBe('NIGHT_HUNTER_SHOOT');
  return events;
}

/** 保留 HTTP 建局时生成的会话、发牌事件和真人座位，只续写同种子引擎走出的后续事件。 */
export async function nightQueryTable(playerSeat: SeatId, killTarget: 4 | 5 | 6) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const app = buildApp({ store, channels, bus });
  onTestFinished(async () => {
    await app.close();
  });
  const session = await registry.createSession();
  const headers = { cookie: `session=${session.id}` };
  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    headers,
    payload: { seed, playerSeat, mode: 'slaughter-side', aiMode: 'scripted' },
  });
  expect(created.statusCode).toBe(201);
  const { gameId } = created.json<CreateGameResponse>();
  const events = history(killTarget);

  async function advance(phase: Phase) {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('对局已丢失');
    const end = events.find(
      (event) =>
        event.seq > record.events.length &&
        event.type === 'PHASE_CHANGED' &&
        event.payload.to === phase,
    );
    if (!end) throw new Error(`缺少下一次 ${phase} 转场`);
    const delta = events.slice(record.events.length, end.seq).map((event) => ({
      ...event,
      gameId,
      ts: record.createdAt + event.seq,
    }));
    const state = registry.stateOf(await registry.appendEvents(record, delta));
    expect(state.phase).toBe(phase);
    return state;
  }

  function get(suffix = '') {
    return app.inject({ method: 'GET', headers, url: `/api/games/${gameId}${suffix}` });
  }

  async function read(pending?: string) {
    const response = await get(pending === undefined ? '' : `?pending=${pending}`);
    expect(response.statusCode).toBe(200);
    return response.json<{ view: ProjectedContext; timer: PhaseTimer | null }>();
  }
  return { advance, get, read, channels, gameId, registry };
}
