import { expect, it } from 'vitest';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { finishedGame } from '../fixtures/finished-replay';

it('RFC-037 · 私有视图不增加终局证据，进行中和其他会话都取不到快照或席位', async () => {
  const { buildApp } = await import('@server/app');
  const { StreamBus } = await import('@server/stream/bus');
  const { registry, record, store, session } = await finishedGame();
  const other = await registry.createSession();
  const game = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 5,
    playerSeat: 1,
  });
  const app = buildApp({ store, bus: new StreamBus() });
  const read = (id: string, path: string, who: string) =>
    app.inject({
      method: 'GET',
      url: '/api/games/' + id + path,
      headers: { cookie: 'session=' + who },
    });
  try {
    const playing = await read(game.gameId, '', session.id);
    expect(playing.statusCode).toBe(200);
    expect(playing.body).not.toContain('"evidence"');
    for (const suffix of ['/replay', '/replay/seat/2?seq=4']) {
      const foreign = await read(record.gameId, suffix, other.id);
      expect(foreign.statusCode).toBe(404);
      expect(foreign.json()).toEqual({ error: 'GAME_NOT_FOUND', message: '对局不存在' });
      const active = await read(game.gameId, suffix, session.id);
      expect(active.statusCode).toBe(404);
      expect(active.json()).toEqual({ error: 'NOT_FINISHED', message: '对局还没有结束' });
    }
    const before = await read(record.gameId, '/replay', session.id);
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual(record.snapshot);
    await registry.release(record.gameId);
    const expired = await read(record.gameId, '/replay/seat/2?seq=4', session.id);
    expect(expired.statusCode).toBe(410);
    expect(expired.json()).toEqual({ error: 'GAME_EXPIRED', message: '对局已释放' });
    expect((await read(record.gameId, '/replay', session.id)).json()).toEqual(before.json());
  } finally {
    await app.close();
  }
});

it('RFC-037 · 真实终局的四种证据与事件相符，离线局保留原票但不虚构动机', async () => {
  const { record } = await finishedGame();
  const s = ReplaySnapshotSchema.parse(record.snapshot);
  const evidence = s.timeline.flatMap((e) => (e.evidence ? [e.evidence.kind] : []));
  expect(new Set(evidence)).toEqual(new Set(['speech', 'ballot', 'exile', 'end']));
  expect(s.thoughts).toEqual([]);
  for (const item of s.timeline) {
    const source = record.events.find((e) => e.seq === item.seq);
    const proof = item.evidence;
    if (proof?.kind === 'speech') {
      expect(['SPEECH', 'LAST_WORDS', 'SHERIFF_SPEECH']).toContain(source?.type);
      expect(source?.payload).toMatchObject({ seat: proof.seat, text: proof.text });
      expect(proof.thoughtSeq).toBeUndefined();
    }
    if (proof?.kind === 'ballot') {
      expect(source?.type).toBe('VOTE_REVEALED');
      expect(source?.payload).toMatchObject({
        countedVotes: proof.votes,
        sheriffSeat: proof.sheriffSeat,
      });
      expect(proof.votes.every((v) => v.thoughtSeq === undefined)).toBe(true);
    }
    if (proof?.kind === 'exile') {
      expect(source?.payload).toEqual({ cause: 'lynch', seat: proof.seat });
      expect(s.timeline.find((e) => e.seq === proof.ballotSeq)).toMatchObject({
        day: item.day,
        evidence: { kind: 'ballot' },
      });
    }
    if (proof?.kind === 'end') expect(source?.type).toBe('GAME_ENDED');
  }
});
