import { expect, it, onTestFinished } from 'vitest';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import type { CallMeta } from '@server/llm/meta';
import { usageMetaLog, usageDetailsOf, resetUsage } from '@server/llm/usage';
import { scriptedAgent } from '@server/ai/agent';
import { finishedGame } from '../fixtures/finished-replay';

function call(gameId: string, changes: Partial<CallMeta> = {}) {
  const entry: CallMeta = {
    gameId,
    seat: 2,
    seq: 7,
    day: 1,
    phase: 'DAY_SPEECH',
    model: 'fixture',
    thinking: true,
    attempt: 1,
    latencyMs: 1,
    ok: true,
    inputTokens: 6,
    outputTokens: 3,
    cachedTokens: 0,
    ...changes,
  };
  usageMetaLog.record(entry);
}

it.each(['赛后调用', '内存计数已释放'])(
  '终局补写审计保留截至终局的实际请求与已知用量，%s',
  async (kind) => {
    const { registry, record } = await finishedGame(undefined, scriptedAgent, (_r, _s, initial) => {
      call(initial.gameId, {
        ok: false,
        inputTokens: null,
        outputTokens: null,
        cachedTokens: null,
      });
      call(initial.gameId, { attempt: 2, cachedTokens: 2 });
      call(initial.gameId, { selection: 2 });
    });
    const { gameId } = record;
    onTestFinished(() => resetUsage(gameId));
    const expected = { calls: 3, inputTokens: 12, outputTokens: 6, cachedTokens: 2 };
    expect(usageDetailsOf(gameId)).toEqual({
      ...expected,
      missing: { inputTokens: 1, outputTokens: 1, cachedTokens: 1 },
    });
    const initial = ReplaySnapshotSchema.parse(record.snapshot);
    expect(initial.usage).toEqual(expected);
    expect(initial.degraded).toEqual([]);
    if (kind === '赛后调用') call(gameId, { phase: 'POSTMORTEM' });
    else resetUsage(gameId);
    const seq = (record.events.at(-1)?.seq ?? 0) + 1;
    const after = await registry.appendEvents(record, [
      {
        gameId,
        seq,
        ts: Date.now(),
        type: 'AI_THOUGHT',
        visibleTo: 'server',
        payload: { seat: 2, decisionSeq: 7, reason: '最后的选择' },
      },
    ]);
    const snapshot = ReplaySnapshotSchema.parse(after.snapshot);
    expect(snapshot.thoughts.at(-1)?.reason).toBe('最后的选择');
    expect(snapshot.usage).toEqual(expected);
    await registry.release(gameId);
    expect(ReplaySnapshotSchema.parse((await registry.getGame(gameId))?.snapshot).usage).toEqual(
      expected,
    );
  },
);

it('连续三轮代发后恢复，四次请求只记三个原始降级序号', async () => {
  let calls = 0;
  let id = '';
  const { record } = await finishedGame(
    undefined,
    async (input) => {
      if (input.phase === 'DAY_SPEECH' && calls < 4) {
        calls++;
        call(id, { ok: calls === 4 });
        if (calls < 4) return { action: undefined, timedOut: true };
      }
      return scriptedAgent(input);
    },
    (_r, _s, initial) => {
      id = initial.gameId;
    },
  );
  onTestFinished(() => resetUsage(record.gameId));
  const snapshot = ReplaySnapshotSchema.parse(record.snapshot);
  const original = record.events.filter((e) => e.type === 'DEGRADED').map((e) => e.seq);
  expect(original).toHaveLength(3);
  expect(snapshot.degraded).toEqual(original);
  expect(
    snapshot.timeline.filter((e) => e.speechSource === 'system').map((e) => e.degradedSeq),
  ).toEqual(original);
  expect(snapshot.usage).toEqual({ calls: 4, inputTokens: 24, outputTokens: 12, cachedTokens: 0 });
});
