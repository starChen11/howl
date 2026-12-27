import { expect, it, onTestFinished } from 'vitest';
import { buildApp } from '@server/app';
import { StreamBus } from '@server/stream/bus';
import type { EventEnvelope } from '@shared/events';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { finishedGame } from '../fixtures/finished-replay';

it.each(['wolves', 'public', 'server'] as const)(
  '狼聊故障按原行动授权，故障前、当时、转场后都不追加事后说明，存储可见性 %s',
  async (visibleTo) => {
    const { registry, record, store, session } = await finishedGame();
    const { gameId } = record;
    const seats = ReplaySnapshotSchema.parse(record.snapshot).seats;
    const wolves = seats.filter((s) => s.role === 'wolf');
    const villager = seats.find((s) => s.role !== 'wolf');
    const owner = wolves[0],
      peer = wolves[1];
    const first = record.events[0];
    if (!first || !owner || !peer || !villager) throw new Error('缺少开局样本');
    const problem: EventEnvelope = {
      gameId,
      seq: 2,
      ts: first.ts,
      type: 'DEGRADED',
      visibleTo,
      payload: {
        seat: owner.seat,
        phase: 'NIGHT_WOLF_CHAT',
        reason: '私有诊断',
        chatSeenThrough: 9,
      },
    };
    const rest = record.events.slice(1).map((e) => ({ ...e, seq: e.seq + 1 }));
    const transition = rest.find((e) => e.type === 'PHASE_CHANGED');
    if (!transition) throw new Error('没有转场');
    await registry.appendEvents({ ...record, events: [first, problem, ...rest] }, []);
    const app = buildApp({ store, bus: new StreamBus() });
    onTestFinished(async () => {
      await app.close();
    });
    const read = (path: string, id = session.id) =>
      app.inject({
        method: 'GET',
        url: '/api/games/' + gameId + '/replay' + path,
        headers: { cookie: 'session=' + id },
      });
    for (const seat of [owner.seat, peer.seat, villager.seat]) {
      for (const seq of [1, 2, transition.seq]) {
        const response = await read('/seat/' + seat + '?seq=' + seq);
        expect(response.statusCode).toBe(200);
        const { view } = response.json<{
          view: { publicEvents: EventEnvelope[]; privateEvents: EventEnvelope[] };
        }>();
        const events = [...view.publicEvents, ...view.privateEvents];
        expect(events.every((e) => e.seq <= seq)).toBe(true);
        const fault = events.find((e) => e.seq === 2);
        if (seq >= 2 && seat !== villager.seat && visibleTo !== 'server') {
          expect(fault?.payload).toMatchObject({ seat: owner.seat, phase: 'NIGHT_WOLF_CHAT' });
        } else expect(fault).toBeUndefined();
        expect(response.body).not.toMatch(/私有诊断|chatSeenThrough|degradedSeq/);
      }
    }
    const another = await registry.createSession();
    expect((await read('/seat/' + peer.seat + '?seq=2', another.id)).statusCode).toBe(404);
    expect((await read('', another.id)).statusCode).toBe(404);
    const full = await read('');
    expect(full.statusCode).toBe(200);
    expect(full.body).not.toContain('私有诊断');
    const snapshot = ReplaySnapshotSchema.parse(full.json());
    expect(snapshot.degraded).toContain(2);
    expect(snapshot.timeline.find((e) => e.seq === 2)?.degradation?.seat).toBe(owner.seat);
  },
);
