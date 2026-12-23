import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EventEnvelope, GameEventMap } from '@shared/events';
import { createLlmAgent, scriptedAgent, type Decider } from '@server/ai/agent';
import { decide, type DecideInput } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import type { Decision } from '@server/llm/schema';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { runSelfplay } from '@server/selfplay/runner';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { chatResponse } from './client-fixture';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const seed = 20_261_117;
const mode = 'slaughter-side';
const wolves = [2, 3, 8];
type Failure = 'wolf-vote' | 'witch' | 'sheriff-speech';

function responseFor(decision: Decision) {
  return chatResponse({ choices: [{ message: { content: JSON.stringify(decision) } }] });
}

function reply({ ctx: { pending } }: DecideInput, failure: Failure) {
  if (pending === 'chat')
    return responseFor({ action: 'chat', speech: '建议刀五', reason: '首夜意见' });
  if (pending === 'wolf-vote')
    return failure === pending
      ? chatResponse({}, 400)
      : responseFor({ action: 'kill', target: 5, reason: '按计划投票' });
  if (pending === 'witch')
    return failure === pending
      ? responseFor({ action: 'poison', target: 4, reason: '被拒的动机' })
      : responseFor({ action: 'none', reason: '保留药水' });
  if (pending === 'sheriff-speech') {
    // 有效流式发言恰在模型的 4 秒预算用完时到达。
    vi.setSystemTime(Date.now() + 4_000);
    const content = JSON.stringify({ action: 'speak', speech: '迟到发言', reason: '迟到动机' });
    const data = JSON.stringify({ choices: [{ delta: { content } }] });
    return new Response(`data: ${data}\n\ndata: [DONE]\n\n`, {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  }
  throw new Error('收到测试外的请求');
}

/** 1 号玩家查验 2 号，4 号女巫，2、3 号竞选。两条入口仅注入相同的输入和模型回答。 */
function agentFor(gameId: string, failure: Failure): Decider {
  const model = createLlmAgent({
    gameId,
    mode,
    decideFn: (config, input) =>
      decide({ ...config, fetchImpl: async () => reply(input, failure) }, input),
  });
  return async (turn) => {
    const { phase, ctx } = turn;
    const seat = ctx.self.seat;
    if (ctx.day !== 1) return scriptedAgent(turn);
    if (phase === 'DAY_SHERIFF_SIGNUP')
      return {
        action: { type: 'SHERIFF_SIGNUP', seat, ts: Date.now(), run: seat === 2 || seat === 3 },
      };
    if (
      phase === 'NIGHT_WOLF_CHAT' ||
      phase === 'NIGHT_WOLVES' ||
      phase === 'NIGHT_WITCH' ||
      (phase === 'DAY_SHERIFF_SPEECH' && failure === 'sheriff-speech' && seat === 2)
    )
      return model(turn);
    return scriptedAgent(turn);
  };
}

function sample(events: readonly EventEnvelope[]) {
  const end = events.find(
    (e) =>
      e.type === 'PHASE_CHANGED' &&
      (e.payload as GameEventMap['PHASE_CHANGED']).to === 'DAY_SHERIFF_WITHDRAW',
  );
  if (!end) throw new Error('没有完成竞选发言');
  const opening = events.filter((e) => e.seq <= end.seq);
  return {
    calls: callsOf(end.gameId),
    events: (type: EventEnvelope['type']) => opening.filter((e) => e.type === type),
    thoughts: opening
      .filter((e) => e.type === 'AI_THOUGHT')
      .map((e) => e.payload as GameEventMap['AI_THOUGHT']),
  };
}

const skip = () => ({ kind: 'skip' as const });

async function play(entry: '网页' | '自动对局', failure: Failure) {
  if (entry === '自动对局') {
    let capture: ReturnType<typeof sample> | undefined;
    const outcomes = await runSelfplay({
      seed,
      games: 1,
      playerInput: skip,
      decide: ({ gameId }) => agentFor(gameId, failure),
      onGame(_outcome, events) {
        capture = sample(events);
      },
    });
    expect(outcomes).toMatchObject([{ ok: true }]);
    if (!capture) throw new Error('缺少自动对局记录');
    return capture;
  }
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    seed,
    mode,
    playerSeat: 1,
    aiMode: 'model',
  });
  const { record } = await runGame({
    registry,
    session,
    gameId,
    wolfAiReady: 'model',
    decide: agentFor(gameId, failure),
    input: {
      async read() {
        return skip();
      },
      close() {},
    },
    output: { emit() {}, async flush() {} },
    maxSteps: 10,
  });
  return sample(record.events);
}

describe.each(['网页', '自动对局'] as const)('C-460 · %s的模型失败补位', (entry) => {
  it('三狼先讨论再投票，狼票均返回 HTTP 400，只能确认弃权', async () => {
    const { events, calls, thoughts } = await play(entry, 'wolf-vote');
    expect(events('WOLF_CHAT_POSTED')).toMatchObject(
      wolves.map((seat) => ({ payload: { seat, text: '建议刀五' } })),
    );
    const failed = calls.filter((m) => !m.ok);
    expect(failed.map((m) => m.seat).sort()).toEqual(wolves);
    expect(failed).toMatchObject(wolves.map(() => ({ attempt: 1, failure: 'BAD_REQUEST' })));
    // 首夜转到 3 号先投。末席 2 号的故障在转场后才落盘。
    const order = [3, 8, 2];
    expect(events('DEGRADED')).toMatchObject(
      order.map((seat) => ({
        visibleTo: 'wolves',
        payload: { seat, phase: 'NIGHT_WOLVES' },
      })),
    );
    expect(events('WOLF_VOTE_CAST')).toMatchObject(
      order.map((seat) => ({
        visibleTo: 'wolves',
        payload: { seat, target: 'abstain', confirmed: true },
      })),
    );
    expect(events('WOLF_KILL_CHOSEN')).toEqual([]);
    expect(thoughts.some((t) => t.decisionAction === 'WOLF_VOTE')).toBe(false);
  });

  it('女巫两次选择自己为毒药目标，保留药水，只记一次私密故障', async () => {
    const { events, calls, thoughts } = await play(entry, 'witch');
    expect(events('WOLF_KILL_CHOSEN')).toMatchObject([{ payload: { target: 5 } }]);
    const attempts = calls.filter((m) => m.seat === 4);
    expect(attempts).toMatchObject([
      { selection: 1, attempt: 1, ok: true },
      { selection: 2, attempt: 1, ok: true, seq: attempts[0]?.seq },
    ]);
    expect(events('DEGRADED')).toMatchObject([
      { visibleTo: 'witch', payload: { seat: 4, phase: 'NIGHT_WITCH' } },
    ]);
    expect(events('WITCH_POTION_USED')).toEqual([]);
    expect(events('REJECTED')).toEqual([]);
    expect(thoughts.some((t) => t.seat === 4)).toBe(false);
  });

  it('2 号竞选发言到期，系统代发短句，3 号继续发言', async () => {
    const { events, calls, thoughts } = await play(entry, 'sheriff-speech');
    expect(calls.filter((m) => !m.ok)).toMatchObject([
      { seat: 2, attempt: 1, failure: 'TIMEOUT', latencyMs: 4_000 },
    ]);
    expect(events('SHERIFF_SPEECH')).toMatchObject([
      { visibleTo: 'public', payload: { seat: 2, text: '我先过。' } },
      { visibleTo: 'public', payload: { seat: 3 } },
    ]);
    expect(events('SHERIFF_SPEECH_SKIPPED')).toEqual([]);
    expect(events('DEGRADED')).toMatchObject([
      {
        visibleTo: 'public',
        payload: { seat: 2, phase: 'DAY_SHERIFF_SPEECH', fallbackText: '我先过。' },
      },
    ]);
    expect(thoughts.some((t) => t.phase === 'DAY_SHERIFF_SPEECH')).toBe(false);
  });
});
