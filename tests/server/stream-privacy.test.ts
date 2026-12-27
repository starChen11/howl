import { describe, expect, it, onTestFinished } from 'vitest';

import { currentSpeaker } from '@engine/phases/day';
import { buildApp } from '@server/app';
import { GameRegistry, type SessionRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import type { SeatId } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { parseSseData, type StreamMessage } from '@shared/stream';

import { startedState } from '../fixtures/states';
import { advanceToDaySpeech } from '../helpers/day';

const SEED = 20_261_117;
function parsedFrames(body: string): StreamMessage[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => parseSseData(line.slice(6)))
    .filter((message): message is StreamMessage => message !== undefined);
}
function assertNoSyntheticDiagnostics(body: string) {
  expect(body).not.toMatch(/SYNTH_DIAG_|chatSeenThrough/);
}
function observedStream(store: InMemoryMetaStore) {
  let notify = () => {};
  const ready = new Promise<void>((resolve) => {
    notify = resolve;
  });
  class ObservedBus extends StreamBus {
    override onEnd(gameId: string, listener: () => void) {
      const unsubscribe = super.onEnd(gameId, listener);
      notify();
      return unsubscribe;
    }
  }
  const bus = new ObservedBus();
  const app = buildApp({ store, bus });
  onTestFinished(async () => {
    await app.close();
  });
  return { bus, app, ready };
}

async function collectStream(
  store: InMemoryMetaStore,
  session: SessionRecord,
  gameId: string,
  urlSuffix = '',
  headers: Record<string, string> = {},
  cached?: StreamMessage,
) {
  const { bus, app, ready } = observedStream(store);
  if (cached) bus.publish(gameId, cached);
  const pending = app.inject({
    method: 'GET',
    url: `/api/games/${gameId}/stream${urlSuffix}`,
    headers: { cookie: `session=${session.id}`, ...headers },
  });
  await ready;
  bus.end(gameId);
  const response = await pending;
  return { response, frames: parsedFrames(response.body) };
}
async function setupDiagnosticGame(observerRole: 'villager' | 'wolf') {
  const preview = startedState({ seed: SEED });
  const wolfSeat = preview.seats.find((seat) => seat.role === 'wolf')?.seat;
  const villagerSeat = preview.seats.find((seat) => seat.role === 'villager')?.seat;
  const seerSeat = preview.seats.find((seat) => seat.role === 'seer')?.seat;
  if (wolfSeat === undefined || villagerSeat === undefined || seerSeat === undefined) {
    throw new Error('缺少测试角色');
  }
  const playerSeat = observerRole === 'wolf' ? wolfSeat : villagerSeat;

  const store = new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const created = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: SEED,
    playerSeat,
  });

  let record = await advanceToDaySpeech(registry, session, created);
  async function speak(speechSource: 'speaker' | 'system') {
    const state = registry.stateOf(record);
    const seat = currentSpeaker(state);
    if (seat === undefined) throw new Error('缺少发言人');
    const result = await registry.submit(
      session,
      record,
      { type: 'SPEECH', ts: 3, seat, text: '我先过。' } as never,
      state.seq,
      { speechSource },
    );
    if (!result.ok) throw new Error('提交发言失败');
    record = result.record;
    const speech = result.events.find((e) => e.type === 'SPEECH');
    if (!speech) throw new Error('缺少发言事件');
    return { seat, seq: speech.seq };
  }
  const original = await speak('speaker');
  const fallback = await speak('system');

  const faults: EventEnvelope[] = [];
  function fault(
    seat: SeatId,
    phase: string,
    reason?: string,
    visibleTo: EventEnvelope['visibleTo'] = 'public',
    extra: Record<string, unknown> = {},
  ) {
    const seq = registry.stateOf(record).seq + 1 + faults.length;
    faults.push({
      gameId: record.gameId,
      seq,
      ts: seq,
      type: 'DEGRADED',
      visibleTo,
      payload: { seat, phase, ...(reason === undefined ? {} : { reason }), ...extra },
    });
    return seq;
  }
  const publicDiagSeq = fault(
    fallback.seat,
    'DAY_SPEECH',
    'SYNTH_DIAG_PUBLIC_SPEECH_502',
    'public',
    {
      fallbackText: '我先过。',
      speechSeq: fallback.seq,
      chatSeenThrough: 41,
      rawError: 'SYNTH_DIAG_EXTRA',
    },
  );
  const validTimeoutSeq = fault(original.seat, 'DAY_SHERIFF_SIGNUP', 'timeout');
  const missingReasonSeq = fault(original.seat, 'DAY_SHERIFF_SIGNUP');
  const wolfPrivateSeqs = [1, 2].map(() =>
    fault(wolfSeat, 'NIGHT_WOLF_CHAT', 'SYNTH_DIAG_PRIVATE', 'wolves', {
      chatSeenThrough: 42,
      fallbackText: 'SYNTH_DIAG_PRIVATE_TEXT',
    }),
  );
  const votePrivateSeq = fault(seerSeat, 'DAY_VOTE', 'SYNTH_DIAG_VOTE', `self:${seerSeat}`);
  record = await registry.appendEvents(record, faults);
  for (const e of faults) {
    if (e.seq === missingReasonSeq) continue;
    const { seat, phase } = e.payload as {
      seat: SeatId;
      phase: 'DAY_SPEECH' | 'DAY_SHERIFF_SIGNUP' | 'NIGHT_WOLF_CHAT' | 'DAY_VOTE';
    };
    record = await registry.recordDecisionOutcome(record, {
      decisionSeq: e.seq - 1,
      seat,
      day: 1,
      phase,
      status: 'degraded',
      visibleTo: e.visibleTo,
      anchorSeq: e.seq,
      degradedSeq: e.seq,
      ...(e.seq === publicDiagSeq ? { speechSeq: fallback.seq } : {}),
      reason: e.seq === validTimeoutSeq ? 'timeout' : 'unknown',
    });
  }
  return {
    store,
    registry,
    session,
    record,
    playerSeat,
    wolfSeat,
    villagerSeat,
    verbatimSeq: original.seq,
    fallbackSpeechSeq: fallback.seq,
    publicDiagSeq,
    validTimeoutSeq,
    missingReasonSeq,
    wolfPrivateSeqs,
    votePrivateSeq,
  };
}

describe('C-477 · 普通 GET、操作回执、冷开流与续传的诊断保护与权限隔离', () => {
  it('普通 GET 与操作回执不含合成诊断原文；无权者不见私密失败，原服务端记录保留', async () => {
    const fixture = await setupDiagnosticGame('villager');
    const storedBefore = structuredClone(
      (await fixture.registry.getGame(fixture.record.gameId))?.events,
    );
    const app = buildApp({ store: fixture.store, bus: new StreamBus() });
    onTestFinished(async () => {
      await app.close();
    });
    const cookie = `session=${fixture.session.id}`;

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/games/${fixture.record.gameId}`,
      headers: { cookie },
    });
    expect(getRes.statusCode).toBe(200);
    assertNoSyntheticDiagnostics(getRes.body);
    expect(getRes.body).not.toContain('NIGHT_WOLF_CHAT');

    const { view } = getRes.json<{ view: ProjectedContext }>();
    expect(view.publicEvents.find((e) => e.seq === fixture.verbatimSeq)?.payload).toMatchObject({
      text: '我先过。',
      speechSource: 'speaker',
    });
    expect(view.publicEvents.find((e) => e.seq === fixture.publicDiagSeq)?.payload).toMatchObject({
      reason: 'unknown',
      phase: 'DAY_SPEECH',
      fallbackText: '我先过。',
      speechSeq: fixture.fallbackSpeechSeq,
    });
    const validPayload = view.publicEvents.find((e) => e.seq === fixture.validTimeoutSeq)?.payload;
    expect(validPayload).toMatchObject({ reason: 'timeout', phase: 'DAY_SHERIFF_SIGNUP' });
    const missingEvent = view.publicEvents.find((e) => e.seq === fixture.missingReasonSeq);
    const missingPayload = missingEvent?.payload as Record<string, unknown>;
    expect('reason' in missingPayload).toBe(false);
    expect(view.privateEvents.filter((e) => e.type === 'DEGRADED')).toEqual([]);

    // 玩家提交合法动作或常规动作回执同样走可见历史过滤，不泄诊断原文。
    const state = fixture.registry.stateOf(fixture.record);
    const actionRes = await app.inject({
      method: 'POST',
      url: `/api/games/${fixture.record.gameId}/actions`,
      headers: { cookie },
      payload: {
        expectedVersion: state.seq,
        action: { type: 'SPEECH_SKIP', ts: 99, seat: fixture.playerSeat },
      },
    });
    expect(actionRes.statusCode).toBe(200);
    assertNoSyntheticDiagnostics(actionRes.body);
    expect(actionRes.body).not.toContain('NIGHT_WOLF_CHAT');

    const storedAfter = (await fixture.registry.getGame(fixture.record.gameId))?.events;
    expect(storedAfter?.slice(0, storedBefore?.length)).toEqual(storedBefore);
    const rawDiag = storedAfter?.find((event) => event.seq === fixture.publicDiagSeq);
    expect((rawDiag?.payload as { reason?: string } | undefined)?.reason).toBe(
      'SYNTH_DIAG_PUBLIC_SPEECH_502',
    );
  });

  it.each(['villager', 'wolf'] as const)(
    '总线和对局记录同时有同一条私密故障，%s 冷开和续传都只收到有权看的那一份',
    async (role) => {
      const { store, session, record, wolfPrivateSeqs, wolfSeat } = await setupDiagnosticGame(role);
      const [id] = wolfPrivateSeqs;
      if (id === undefined) throw new Error('缺少狼队私密故障');
      const fault = {
        type: 'degraded',
        id,
        phase: 'NIGHT_WOLF_CHAT',
        seat: wolfSeat,
        reason: 'unknown',
        consecutive: 3,
      } as const;
      for (const headers of [{}, { 'last-event-id': String(id - 1) }] as Record<string, string>[]) {
        const { response, frames } = await collectStream(
          store,
          session,
          record.gameId,
          '',
          headers,
          fault,
        );
        expect(response.statusCode).toBe(200);
        assertNoSyntheticDiagnostics(response.body);
        expect(frames.filter((frame) => frame.id === id)).toEqual(role === 'wolf' ? [fault] : []);
        if (role === 'villager') expect(response.body).not.toContain('NIGHT_WOLF_CHAT');
      }
    },
  );

  it('冷开流与 Last-Event-ID 续传均收窄原因；无权者不见私密失败及计数，授权狼席见收窄后的私有记录', async () => {
    const villagerFx = await setupDiagnosticGame('villager');
    const cold = await collectStream(
      villagerFx.store,
      villagerFx.session,
      villagerFx.record.gameId,
    );
    expect(cold.response.statusCode).toBe(200);
    assertNoSyntheticDiagnostics(cold.response.body);
    expect(cold.response.body).not.toContain('NIGHT_WOLF_CHAT');

    const coldDegraded = cold.frames.filter((frame) => frame.type === 'degraded');
    expect(coldDegraded).toEqual([
      expect.objectContaining({
        id: villagerFx.publicDiagSeq,
        reason: 'unknown',
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        speechSeq: villagerFx.fallbackSpeechSeq,
        consecutive: 1,
      }),
      expect.objectContaining({
        id: villagerFx.validTimeoutSeq,
        reason: 'timeout',
        phase: 'DAY_SHERIFF_SIGNUP',
        consecutive: 2,
      }),
      expect.objectContaining({
        id: villagerFx.missingReasonSeq,
        phase: 'DAY_SHERIFF_SIGNUP',
      }),
    ]);
    expect('reason' in (coldDegraded[2] as Record<string, unknown>)).toBe(false);
    expect(cold.frames.find((frame) => frame.id === villagerFx.verbatimSeq)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: '我先过。',
        speechSource: 'speaker',
      }),
    );

    const resumed = await collectStream(
      villagerFx.store,
      villagerFx.session,
      villagerFx.record.gameId,
      '',
      { 'last-event-id': String(villagerFx.publicDiagSeq - 1) },
    );
    expect(resumed.response.statusCode).toBe(200);
    assertNoSyntheticDiagnostics(resumed.response.body);
    expect(resumed.frames.map((frame) => frame.id)).toEqual([
      villagerFx.publicDiagSeq,
      villagerFx.validTimeoutSeq,
      villagerFx.missingReasonSeq,
    ]);

    // 超窗时：好人只有 2 次可见降级（不含隐藏狼聊失败），不得凭私密失败置 warned。
    const villagerGapBus = new StreamBus();
    const villagerApp = buildApp({ store: villagerFx.store, bus: villagerGapBus });
    onTestFinished(async () => {
      await villagerApp.close();
    });
    const baseId = villagerFx.registry.stateOf(villagerFx.record).seq + 1;
    for (let index = 0; index < 205; index += 1) {
      villagerGapBus.publish(villagerFx.record.gameId, {
        type: 'delta',
        id: baseId,
        seat: villagerFx.villagerSeat,
        text: '字',
      });
    }
    const villagerGap = await villagerApp.inject({
      method: 'GET',
      url: `/api/games/${villagerFx.record.gameId}/stream`,
      headers: { cookie: `session=${villagerFx.session.id}`, 'last-event-id': '1' },
    });
    assertNoSyntheticDiagnostics(villagerGap.body);
    expect(parsedFrames(villagerGap.body)).toEqual([
      expect.objectContaining({ type: 'error', message: 'SNAPSHOT_REQUIRED' }),
    ]);
    const gapFrame = parsedFrames(villagerGap.body)[0] as { warned?: boolean } | undefined;
    expect(gapFrame?.warned).toBeUndefined();

    // 授权狼席：能看到私有狼聊降级与真实连续计数（1, 2, 3, 4），但原因已收窄且无诊断原文。
    const wolfFx = await setupDiagnosticGame('wolf');
    const wolfCold = await collectStream(wolfFx.store, wolfFx.session, wolfFx.record.gameId);
    expect(wolfCold.response.statusCode).toBe(200);
    assertNoSyntheticDiagnostics(wolfCold.response.body);
    const wolfPrivateFrames = wolfCold.frames.filter((frame) =>
      wolfFx.wolfPrivateSeqs.includes(frame.id),
    );
    expect(wolfPrivateFrames).toEqual(
      wolfFx.wolfPrivateSeqs.map((id, i) => ({
        type: 'degraded',
        id,
        seat: wolfFx.wolfSeat,
        reason: 'unknown',
        phase: 'NIGHT_WOLF_CHAT',
        consecutive: 3 + i,
      })),
    );
    expect(wolfCold.frames.some((frame) => frame.id === wolfFx.votePrivateSeq)).toBe(false);

    // 快照恢复连接同样不泄诊断原文且不循环要求快照。
    const snapshotVersion = wolfFx.registry.stateOf(wolfFx.record).seq;
    const recovered = await collectStream(
      wolfFx.store,
      wolfFx.session,
      wolfFx.record.gameId,
      `?after=${snapshotVersion}&version=${snapshotVersion}&snapshot=1`,
    );
    expect(recovered.response.statusCode).toBe(200);
    expect(recovered.response.body).not.toContain('SNAPSHOT_REQUIRED');
    assertNoSyntheticDiagnostics(recovered.response.body);
  });
});
