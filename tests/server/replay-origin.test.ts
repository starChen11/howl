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

it.each([0, 1, 2])(
  '历史先写故障再写短句，夹 %i 条其他席位的隐藏故障，读取与释放保留关联',
  async (gap) => {
    const { read, save, record, registry, speech, problem } = await archive();
    const { formatPerspectiveEvent } = await import('@client/replay-labels');
    const { project } = await import('@server/project');
    const events = structuredClone(record.events);
    const i = events.findIndex((e) => e.seq === speech.seq);
    const original = events[i],
      fault = events[i + 1];
    const d = problem.degradation;
    if (
      !original ||
      original.type !== 'SPEECH' ||
      !fault ||
      fault.type !== 'DEGRADED' ||
      !d?.fallbackText
    )
      throw new Error('缺同一轮发言与补位');
    const seat = d.seat;
    const text = d.fallbackText;
    events[i] = {
      ...fault,
      seq: original.seq,
      ts: original.ts,
      payload: { seat, reason: 'model-error', fallbackText: text },
    };
    events[i + 1] = { ...original, seq: fault.seq, payload: { seat, text } };
    const extras = Array.from({ length: gap }, (_, n) => ({
      ...fault,
      ts: original.ts,
      payload: { seat: ((seat + n) % 9) + 1, reason: 'model-error', fallbackText: '私密故障' },
    }));
    events.splice(i + 1, 0, ...extras);
    for (const [index, event] of events.entries()) event.seq = index + 1;
    const speechSeq = original.seq + gap + 1;
    const state = registry.stateOf({ ...record, events });
    const view = project({ state, events, observer: 1, pending: null });
    const notice = view.publicEvents.find((e) => e.seq === original.seq);
    if (!notice) throw new Error('缺少公开提示');
    expect(notice.payload).toMatchObject({ speechSeq });
    expect(JSON.stringify(view.publicEvents)).not.toContain('私密故障');
    expect(formatPerspectiveEvent(notice)).toContain('系统代发');
    await save(events);
    for (const release of [false, true]) {
      if (release) await registry.release(record.gameId);
      const snapshot = await read();
      expect(snapshot.timeline.find((e) => e.seq === speechSeq)).toMatchObject({
        speechSource: 'system',
        degradedSeq: original.seq,
      });
      expect(snapshot.timeline.find((e) => e.seq === original.seq)?.degradation).toMatchObject({
        seat,
        speechSeq,
        source: 'system',
        fallbackText: text,
      });
    }
  },
);

it.each(['发言', '竞选发言', '遗言'])(
  '已释放的旧版%s没有来源字段，不能丢原短句或推断为本人',
  async (title) => {
    const { read, save, speech, problem } = await archive();
    const d = problem.degradation;
    if (!d?.fallbackText) throw new Error('缺少短句');
    const raw = d.seat + ' 号' + title + '：' + d.fallbackText;
    delete speech.speechSource;
    delete speech.degradedSeq;
    delete speech.evidence;
    speech.text = raw;
    delete problem.degradation;
    problem.text =
      d.seat +
      ' 号发言降级：模型超时或调用失败，系统已用短句替代（替代发言：' +
      d.fallbackText +
      '）';
    await save([]);
    const result = await read();
    const line = result.timeline.find((t) => t.seq === speech.seq);
    expect(line?.text).toContain(raw);
    expect(line?.speechSource).toBe('uncertain');
    expect(line?.evidence).toBeUndefined();
    const issue = result.timeline.find((t) => t.seq === problem.seq);
    expect(issue?.text).toContain(d.seat + ' 号');
    expect(issue?.text).toContain('原因未知');
    expect(issue?.text).toContain(d.fallbackText);
    expect(issue?.degradation?.speechSeq).toBeUndefined();
  },
);

it.each(['日期', '所处阶段', '原阶段', '席位', '代发内容'] as const)(
  '双向指针相同，%s冲突也不能认领',
  async (kind) => {
    const { read, save, speech, problem } = await archive();
    const d = problem.degradation;
    if (!d) throw new Error('缺少补位');
    if (kind === '日期') problem.day++;
    if (kind === '所处阶段') problem.phase = 'DAY_LAST_WORDS';
    if (kind === '原阶段') d.phase = 'DAY_LAST_WORDS';
    if (kind === '席位') d.seat = d.seat === 9 ? 8 : 9;
    if (kind === '代发内容') d.fallbackText = '另一句';
    await save([]);
    const result = await read();
    const line = result.timeline.find((t) => t.seq === speech.seq);
    const error = result.timeline.find((t) => t.seq === problem.seq);
    expect(line?.speechSource).toBe('uncertain');
    expect(line?.degradedSeq).toBeUndefined();
    expect(error?.degradation?.source).toBe('uncertain');
    expect(error?.degradation?.speechSeq).toBeUndefined();
  },
);

it('AC4 · 移除诊断字段不改变同局整份终局快照', async () => {
  const { buildReplaySnapshot } = await import('@server/replay/snapshot');
  const { registry, record } = await archive();
  const state = registry.stateOf(record);
  const options = {
    gameId: record.gameId,
    seed: record.seed,
    finishedAt: 42,
    playerSeat: record.playerSeat,
  };
  const incoming = record.events.map((e) => ({
    ...e,
    reasoning_content: '诊断内容',
    payload:
      e.payload && typeof e.payload === 'object'
        ? { ...e.payload, reasoning_content: '诊断内容' }
        : e.payload,
  }));
  const clean = buildReplaySnapshot(state, record.events, options);
  const snapshot = buildReplaySnapshot(state, incoming, options);
  expect(snapshot).toEqual(clean);
  expect(JSON.stringify(snapshot)).not.toContain('诊断内容');
});
