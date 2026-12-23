import { afterEach, expect, it } from 'vitest';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { callsOf, resetUsage, usageMetaLog, usageOf } from '@server/llm/usage';
import { runSelfplay } from '@server/selfplay/runner';
import { summarize } from '@server/selfplay/report';
import { scriptedAgent } from '@server/ai/agent';

afterEach(() => resetUsage());

function log(gameId: string) {
  usageMetaLog.record({
    gameId,
    model: 'unit-test',
    thinking: true,
    phase: 'NIGHT',
    day: 1,
    seat: 2,
    seq: 9,
    latencyMs: 8,
    selection: 1,
    attempt: 1,
    inputTokens: 5,
    outputTokens: null,
    cachedTokens: 0,
    ok: false,
    failure: 'NETWORK',
    errorCode: 'NETWORK',
  });
}

it('释放旧局时明细随局清理，不改变已取的汇总和另一局的用量', async () => {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed: 99,
    playerSeat: 1,
  });
  log(gameId);
  log('other');
  const saved = usageOf(gameId);
  await registry.release(gameId);
  expect(callsOf(gameId)).toEqual([]);
  expect(saved).toEqual({ calls: 1, inputTokens: 5, outputTokens: 0, cachedTokens: 0 });
  expect(usageOf('other')).toEqual(saved);
});

it('自动对局写完每局后只保留汇总，含失败样本中未返回的用量计数', async () => {
  const ids: string[] = [];
  const beforeRelease: number[] = [];
  const results = await runSelfplay({
    games: 2,
    seed: 20261117,
    decide: ({ gameId, seed }) => {
      ids.push(gameId);
      log(gameId);
      if (seed === 20261118) throw new Error('local-test');
      return scriptedAgent;
    },
    onGame: () => {
      beforeRelease.push(callsOf(ids.at(-1) ?? '').length);
    },
  });
  expect(results.map((game) => game.ok)).toEqual([true, false]);
  expect(beforeRelease).toEqual([1, 1]);
  expect(ids.map((id) => callsOf(id).length)).toEqual([0, 0]);
  for (const game of results)
    expect(game.usage).toMatchObject({
      calls: 1,
      missing: { inputTokens: 0, outputTokens: 1, cachedTokens: 0 },
    });
  const summary = summarize(results);
  expect(summary.usage).toEqual({
    calls: 2,
    inputTokens: 10,
    outputTokens: 0,
    cachedTokens: 0,
    missing: { inputTokens: 0, outputTokens: 2, cachedTokens: 0 },
  });
  expect(JSON.stringify(summary)).not.toContain('NETWORK');
});
