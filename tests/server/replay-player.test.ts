import { expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { answerPostmortem } from '@server/postmortem';
import { replayForRead } from '@server/replay/normalize';
import type { ReplaySnapshot } from '@shared/replay';
import { finishedGame } from '../fixtures/finished-replay';

it('终局和释放后读复盘均以原局真人席为准，不按冲突副本替玩家发起拷问', async () => {
  const { record, session, registry, store } = await finishedGame();
  const { gameId, playerSeat } = record;
  const snapshot = replayForRead(record);
  if (!snapshot) throw new Error('缺少终局快照');
  expect(playerSeat).toBe(1);
  const app = buildApp({ store });
  const url = '/api/games/' + gameId + '/replay';
  try {
    for (const released of [false, true]) {
      if (released) await registry.release(gameId);
      const current = await registry.getGame(gameId);
      if (!current) throw new Error('原局丢失');
      expect(current.events.length === 0).toBe(released);
      const saved = { ...current, snapshot: { ...snapshot, playerSeat: 2 } };
      await store.set('game:' + gameId, saved);
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
      const response = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: 'session=' + session.id },
      });
      expect(response.statusCode).toBe(200);
      expect.soft(response.json<ReplaySnapshot>().playerSeat).toBe(playerSeat);
      expect(await registry.getGame(gameId)).toEqual(saved);
    }
  } finally {
    await app.close();
  }
});

it('旧档缺省或错写真人席时，四类拷问保留 AI 的理由，拒绝冒认真人发言和投票动机', async () => {
  const { record } = await finishedGame();
  const base = replayForRead(record);
  if (!base) throw new Error('缺少归档');
  const requests = [
    { kind: 'questions', seat: 2, history: [] },
    { kind: 'answer', seat: 1, target: 2, question: '请解释', history: [] },
    { kind: 'vote', seat: 2, candidates: [1, 2], history: [] },
    { kind: 'speech', seat: 2, reason: '' },
  ] satisfies Parameters<typeof answerPostmortem>[1][];
  const speech = (seat: number, seq: number, text: string): ReplaySnapshot['timeline'][number] => ({
    day: 1,
    phase: 'DAY_SPEECH',
    seq,
    text: seat + ' 号发言：' + text,
    speechSource: 'speaker',
    evidence: { kind: 'speech', seat, text, thoughtSeq: seq + 1 },
  });
  const snapshot: ReplaySnapshot = {
    ...base,
    degraded: [],
    timeline: [
      speech(1, 101, '我先听完'),
      speech(2, 103, '我支持三号'),
      {
        day: 1,
        phase: 'DAY_VOTE',
        seq: 105,
        text: '票型：1→2',
        evidence: {
          kind: 'ballot',
          sheriffSeat: null,
          votes: [{ seat: 1, target: 2, halfVotes: 2, thoughtSeq: 106 }],
        },
      },
    ],
    thoughts: [
      { seq: 102, seat: 1, kind: 'speech', reason: '虚构的发言动机', chose: '' },
      { seq: 104, seat: 2, kind: 'speech', reason: '前后两轮一致', chose: '' },
      { seq: 106, seat: 1, kind: 'vote', reason: '虚构的投票动机', chose: '投 2 号' },
    ],
  };
  for (const seat of [1, 2, undefined]) {
    if (seat === undefined) delete snapshot.playerSeat;
    else snapshot.playerSeat = seat;
    const view = replayForRead({ ...record, events: [], snapshot });
    if (!view) throw new Error('旧档无法读取');
    const bodies: string[] = [];
    for (const req of requests)
      await answerPostmortem(view, req, { DEEPSEEK_API_KEY: 'test' }, async (_, messages) => {
        bodies.push(messages.map((m) => m.content).join('\n'));
        return req.kind === 'questions' ? '[]' : '2';
      });
    expect(bodies).toHaveLength(4);
    for (const body of bodies) {
      expect(body).toContain('我先听完');
      expect.soft(body).toContain('前后两轮一致');
      expect.soft(body).not.toMatch(/虚构的发言动机|虚构的投票动机/);
    }
  }
});
