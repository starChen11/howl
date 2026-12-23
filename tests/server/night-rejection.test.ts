import { describe, expect, it, onTestFinished } from 'vitest';

import type { Action } from '@shared/actions';
import type { Phase, SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { buildApp } from '@server/app';
import { project } from '@server/project';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { skipSheriffElection } from '../fixtures/sheriff';

const seed = 20_261_117;
const ts = 1000;
const mode = 'slaughter-side';
const unavailable = '当前无法执行此操作，请查看本轮提示。';
const restart = { type: 'START', seed, mode, playerSeat: 6, ts } as const;
const skip = { type: 'SPEECH_SKIP', seat: 6, ts } as const;
const probes: Action[] = [
  { type: 'WOLF_CHAT', seat: 6, text: '好', ts },
  { type: 'WOLF_READY', seat: 6, ts },
  { type: 'WOLF_VOTE', seat: 6, target: 5, ts },
  { type: 'WOLF_VOTE_CONFIRM', seat: 6, ts },
  { type: 'SEER_CHECK', seat: 6, target: 2, ts },
  { type: 'WITCH_ACT', seat: 6, potion: 'none', ts },
  { type: 'HUNTER_SHOOT', seat: 6, ts },
];

async function table(playerSeat: SeatId = 6) {
  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const app = buildApp({ store });
  onTestFinished(async () => {
    await app.close();
  });
  const session = await registry.createSession();
  const headers = { cookie: `session=${session.id}` };
  const { gameId } = await registry.createGame(session, {
    seed,
    playerSeat,
    mode,
    aiMode: 'scripted',
  });
  const url = `/api/games/${gameId}`;
  async function record() {
    const saved = await registry.getGame(gameId);
    if (!saved) throw new Error('对局已丢失');
    return saved;
  }
  async function read(suffix = '') {
    const response = await app.inject({ method: 'GET', headers, url: url + suffix });
    expect(response.statusCode).toBe(200);
    return response.json<{ version: number; view: ProjectedContext }>();
  }
  async function post(action: Action) {
    const { version } = await read();
    const response = await app.inject({
      method: 'POST',
      headers,
      url: `${url}/actions`,
      payload: { expectedVersion: version, action },
    });
    expect(response.statusCode).toBe(200);
    const receipt = response.json<{ version: number; events: GameEvent[] }>();
    expect(receipt.version).toBeGreaterThan(version);
    return receipt;
  }
  // 其他席由服务端按真实动作推进，不使用旧版 WOLF_KILL。
  async function act(action: Action) {
    const saved = await record();
    const result = await registry.submit(session, saved, action, registry.stateOf(saved).seq);
    if (!result.ok) throw new Error(result.code);
    expect(result.events.map((event) => event.type)).not.toContain('REJECTED');
    return registry.stateOf(result.record);
  }
  async function advance(phase: Phase) {
    const wolves = [2, 3, 8] as const;
    if (phase === 'NIGHT_WOLF_CHAT') return;
    for (const seat of wolves) await act({ type: 'WOLF_READY', seat, ts });
    if (phase === 'NIGHT_WOLVES') return;
    if (phase === 'NIGHT_WOLF_RUNOFF') {
      for (const [seat, target] of [
        [2, 5],
        [3, 6],
        [8, 7],
      ] as const)
        await act({ type: 'WOLF_VOTE', seat, target, ts });
      return;
    }
    for (const seat of wolves) await act({ type: 'WOLF_VOTE', seat, target: 5, ts });
    if (phase === 'NIGHT_SEER') return;
    await act({ type: 'SEER_CHECK', seat: 1, target: 2, ts });
    if (phase === 'NIGHT_WITCH') return;
    const signup = await act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts });
    await registry.appendEvents(await record(), skipSheriffElection(signup).events);
  }
  return { read, post, act, advance, record, registry };
}

describe('C-444 夜间等待者的拒绝回执与历史', () => {
  it.each([
    'NIGHT_WOLF_CHAT',
    'NIGHT_WOLVES',
    'NIGHT_WOLF_RUNOFF',
    'NIGHT_SEER',
    'NIGHT_WITCH',
    'NIGHT_HUNTER_SHOOT',
  ] as const)('%s 过麦、重复开局与冒用各角色动作都无法探知子阶段', async (phase) => {
    const { read, post, advance, record, registry } = await table();
    await advance(phase);
    const before = registry.stateOf(await record());
    expect(before.phase).toBe(phase);
    expect((await read()).view.pending).toBeNull();
    const actions = [skip, restart, ...probes];
    for (const [index, action] of actions.entries()) {
      const { events, version } = await post(action);
      expect(version).toBe(before.seq + index + 1);
      const last = events.at(-1);
      expect(last).toMatchObject({
        type: 'REJECTED',
        seq: version,
        ts,
        visibleTo: action.type === 'START' ? 'public' : 'self:6',
        payload: {
          actionType: action.type,
          code: 'PHASE_MISMATCH',
          message: unavailable,
        },
      });
      const { view } = await read();
      const history = action.type === 'START' ? view.publicEvents : view.privateEvents;
      expect(history.at(-1)).toEqual(last);
    }
    const saved = await record();
    expect(registry.stateOf(saved)).toEqual({ ...before, seq: before.seq + actions.length });
    for (const action of [skip, restart]) {
      expect(saved.events).toContainEqual(
        expect.objectContaining({
          type: 'REJECTED',
          payload: {
            actionType: action.type,
            code: 'PHASE_MISMATCH',
            message: `阶段 ${phase} 不接受 ${action.type}`,
          },
        }),
      );
    }
    expect(
      saved.events.some(
        (event) =>
          event.type === 'REJECTED' && (event.payload as { code: string }).code === 'NOT_YOUR_TURN',
      ),
    ).toBe(true);
  });

  it('旧拒绝按发生时点投影，排除和逐席回看不变更原始审计，白天仍能接着走', async () => {
    const { read, post, act, advance, record, registry } = await table();
    await advance('NIGHT_HUNTER_SHOOT');
    const own = await post(skip);
    const shared = await post(restart);
    const raw = (await record()).events;
    const audit = JSON.stringify(raw);
    const day = await act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts });
    expect(day.phase).toBe('DAY_SPEECH');
    const invalid = await post(restart);
    expect(invalid.events.at(-1)?.payload).toEqual({
      actionType: 'START',
      code: 'PHASE_MISMATCH',
      message: '阶段 DAY_SPEECH 不接受 START',
    });
    const saved = await record();
    const input = {
      state: registry.stateOf(saved),
      events: saved.events,
      observer: 6,
      pending: null,
    } as const;
    const filtered = project({ ...input, excludeSeq: own.version });
    expect(filtered.privateEvents.some((event) => event.seq === own.version)).toBe(false);
    expect(filtered.publicEvents).toContainEqual(shared.events.at(-1));
    expect(
      filtered.publicEvents.find((event) => event.seq === shared.version)?.payload,
    ).toMatchObject({ message: unavailable });
    // 旧记录未必沿用当前引擎的文案，不能只替换固定字符串。
    const legacy = saved.events.map((event) =>
      event.seq === own.version
        ? {
            ...event,
            payload: {
              actionType: 'SPEECH_SKIP',
              code: 'PHASE_MISMATCH',
              message: '正在等待猎人开枪',
            },
          }
        : event,
    );
    const personal = project({ ...input, events: legacy, excludeSeq: shared.version });
    expect(personal.publicEvents.some((event) => event.seq === shared.version)).toBe(false);
    expect(personal.privateEvents).toContainEqual(own.events.at(-1));
    const { view: current } = await read();
    expect(current.publicEvents).toContainEqual(shared.events.at(-1));
    expect(current.privateEvents).toContainEqual(own.events.at(-1));
    expect((await post(skip)).events.at(-1)?.type).toBe('SPEECH_SKIPPED');
    await act({ type: 'SELF_EXPOSE', seat: 3, ts });
    await act({ type: 'WOLF_READY', seat: 8, ts });
    await act({ type: 'WOLF_VOTE', seat: 8, target: 1, ts });
    await act({ type: 'SEER_CHECK', seat: 1, target: 8, ts });
    expect((await act({ type: 'WITCH_ACT', seat: 4, potion: 'poison', target: 8, ts })).phase).toBe(
      'FINISHED',
    );
    for (const seat of [6, 9]) {
      const { view } = await read(`/replay/seat/${seat}?seq=${shared.version}`);
      expect(view.privateEvents.some((event) => event.seq === own.version)).toBe(seat === 6);
      expect(view.publicEvents).toContainEqual(shared.events.at(-1));
      expect(JSON.stringify(view)).not.toContain('NIGHT_HUNTER_SHOOT');
    }
    expect(JSON.stringify((await record()).events.slice(0, raw.length))).toBe(audit);
  });

  it('开枪前重复开局的公开拒绝不影响本人继续开枪', async () => {
    const { advance, post, read } = await table(5);
    await advance('NIGHT_HUNTER_SHOOT');
    const invalid = await post({ ...restart, playerSeat: 5 });
    expect(invalid.events.at(-1)).toMatchObject({
      type: 'REJECTED',
      visibleTo: 'public',
      payload: { actionType: 'START', code: 'PHASE_MISMATCH', message: unavailable },
    });
    expect((await read()).view.pending).toBe('shoot');
    const shot = await post({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts });
    expect(shot.events).toContainEqual(
      expect.objectContaining({
        type: 'HUNTER_SHOOT',
        payload: { seat: 5, target: 2 },
      }),
    );
    expect((await read()).view.phase).toBe('DAY_SPEECH');
  });

  it('本人用药仍能看到具体拒绝原因并完成合法操作', async () => {
    const { advance, post, read } = await table(4);
    await advance('NIGHT_WITCH');
    const invalid = await post({ type: 'WITCH_ACT', seat: 4, potion: 'heal', target: 4, ts });
    expect(invalid.events.at(-1)).toMatchObject({
      type: 'REJECTED',
      visibleTo: 'self:4',
      payload: { code: 'WITCH_SELF_SAVE', message: expect.stringContaining('不能对自己') },
    });
    const valid = await post({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts });
    expect(valid.version).toBeGreaterThan(invalid.version);
    expect((await read()).view.phase).toBe('DAY_SHERIFF_SIGNUP');
  });
});
