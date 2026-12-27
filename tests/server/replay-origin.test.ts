import { expect, it, onTestFinished } from 'vitest';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import type { ReplaySnapshot } from '@shared/replay';
import { scriptedAgent } from '@server/ai/agent';
import { buildApp } from '@server/app';
import { StreamBus } from '@server/stream/bus';
import { finishedGame } from '../fixtures/finished-replay';

async function archive() {
  let failed = false;
  const { record, registry, store, session } = await finishedGame(undefined, async (input) => {
    if (input.phase === 'DAY_SPEECH' && !failed) {
      failed = true;
      return { action: undefined, timedOut: true };
    }
    return scriptedAgent(input);
  });
  const snapshot = ReplaySnapshotSchema.parse(record.snapshot);
  const speech = snapshot.timeline.find((e) => e.speechSource === 'system');
  const problem = snapshot.timeline.find((e) => e.seq === speech?.degradedSeq);
  const spoken = snapshot.timeline.find(
    (e) => e.speechSource === 'speaker' && e.evidence?.kind === 'speech',
  );
  if (!speech || !problem?.degradation || !spoken) throw new Error('缺少代发、提示或真实发言');
  const app = buildApp({ store, bus: new StreamBus() });
  onTestFinished(async () => {
    await app.close();
  });
  const url = '/api/games/' + record.gameId + '/replay';
  const read = async () => {
    const r = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: 'session=' + session.id },
    });
    expect(r.statusCode).toBe(200);
    return r.json<ReplaySnapshot>();
  };
  const save = async (events = record.events) =>
    store.set('game:' + record.gameId, { ...record, events, snapshot });
  return { record, registry, read, save, snapshot, speech, spoken, problem };
}

it.each([true, false])('快照缺少原关联，有原事件时校准，释放前是否已读 %s', async (firstRead) => {
  const { record, registry, read, save, speech, problem, spoken } = await archive();
  const original = structuredClone({ speech, problem, spoken });
  delete speech.speechSource;
  delete speech.degradedSeq;
  speech.text = '旧版未标记的短句';
  speech.evidence = { kind: 'speech', seat: 3, text: '我先过。' };
  delete spoken.speechSource;
  delete problem.degradation;
  problem.text = '技术诊断不可外发';
  await save();
  const check = async () => {
    const res = await read();
    for (const item of Object.values(original))
      expect.soft(res.timeline.find((e) => e.seq === item.seq)).toEqual(item);
    expect.soft(JSON.stringify(res)).not.toContain('技术诊断不可外发');
  };
  if (firstRead) await check();
  await registry.release(record.gameId);
  await check();
});

it.each(['无标记', '矛盾指向', '重复序号'] as const)(
  '已释放旧局 %s 保留记录，不能让代发冒充原话',
  async (kind) => {
    const { read, save, snapshot, spoken, problem } = await archive();
    if (kind === '无标记') delete spoken.speechSource;
    if (kind === '矛盾指向' && problem.degradation) problem.degradation.speechSeq = spoken.seq;
    if (kind === '重复序号') snapshot.timeline.push(structuredClone(spoken));
    const old = spoken.text;
    await save([]);
    const result = await read();
    const found = result.timeline.filter((e) => e.seq === spoken.seq);
    expect(found).toHaveLength(kind === '重复序号' ? 2 : 1);
    for (const row of found) {
      expect.soft(row.text).toContain(old);
      expect.soft(row.speechSource).toBe('uncertain');
      expect.soft(row.evidence).toBeUndefined();
    }
  },
);

it.each([false, true])(
  '已释放局的署名与降级引用冲突，即使反向引用缺失也不作原话，引用损坏 %s',
  async (invalid) => {
    const { speech, problem, save, read } = await archive();
    if (!problem.degradation) throw new Error('缺少故障记录');
    speech.speechSource = 'speaker';
    speech.evidence = { kind: 'speech', seat: 3, text: '我先过。' };
    if (invalid) speech.degradedSeq = -1;
    delete problem.degradation.speechSeq;
    await save([]);
    const row = (await read()).timeline.find((e) => e.seq === speech.seq);
    expect(row?.speechSource).toBe('uncertain');
    expect(row?.text).toContain(speech.text);
    expect(row?.evidence).toBeUndefined();
    expect(row?.degradedSeq).toBeUndefined();
  },
);

it('已释放快照的故障说明依白名单重建，不把技术原文发给玩家', async () => {
  const { read, save, problem } = await archive();
  if (!problem.degradation) throw new Error('无故障');
  const expected = structuredClone(problem);
  problem.degradation.detail = '私有诊断片段';
  problem.text = '私有诊断片段';
  await save([]);
  const res = await read();
  expect(res.timeline.find((e) => e.seq === problem.seq)).toEqual(expected);
  expect(JSON.stringify(res)).not.toContain('私有诊断片段');
});
