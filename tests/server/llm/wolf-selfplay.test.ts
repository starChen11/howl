import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EventEnvelope, GameEventMap } from '@shared/events';
import { createLlmAgent, scriptedAgent } from '@server/ai/agent';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runSelfplay, type SelfplayOptions } from '@server/selfplay/runner';
import { chatResponse } from './client-fixture';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetUsage();
});

async function playFirstNight(seed: number, decide: SelfplayOptions['decide']) {
  const firstNight: EventEnvelope[] = [];
  let calls: ReturnType<typeof callsOf> = [];
  const outcomes = await runSelfplay({
    games: 1,
    seed,
    decide,
    onGame(_outcome, events) {
      // 回调结束后本局的逐次请求会释放。只取首夜狼聊和第一轮狼票。
      for (const event of events) {
        firstNight.push(event);
        if (
          event.type === 'PHASE_CHANGED' &&
          (event.payload as GameEventMap['PHASE_CHANGED']).from === 'NIGHT_WOLVES'
        ) {
          calls = callsOf(event.gameId);
          break;
        }
      }
    },
  });
  expect(outcomes).toMatchObject([{ ok: true }]);
  expect(firstNight.at(-1)).toMatchObject({
    type: 'PHASE_CHANGED',
    payload: { from: 'NIGHT_WOLVES' },
  });
  expect(firstNight.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
  expect(firstNight.filter((e) => e.type === 'WOLF_VOTE_CAST')).toHaveLength(3);
  expect(firstNight.filter((e) => e.type === 'REJECTED')).toEqual([]);
  return { firstNight, calls };
}

describe.each([
  { seed: 20_261_117, models: [2, 3, 8] },
  { seed: 3, models: [4, 8] },
])('C-459 · 自动对局首夜，AI 狼 $models', ({ seed, models }) => {
  it('内置脚本各发一句，自动准备，不请求模型', async () => {
    const { firstNight, calls } = await playFirstNight(seed, () => scriptedAgent);
    expect(calls).toEqual([]);
    expect(firstNight.filter((e) => e.type === 'DEGRADED')).toEqual([]);
    expect(firstNight.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject(
      models.map((seat) => ({ visibleTo: 'wolves', payload: { seat, text: '今晚刀他' } })),
    );
    // 脚本自动准备。1 号是狼时，两名队友在读取 1 号的输入之前均已准备。
    const order = seed === 3 ? [4, 8, 1] : models;
    expect(firstNight.filter((e) => e.type === 'WOLF_READY_MARKED')).toMatchObject(
      order.map((seat) => ({ payload: { seat } })),
    );
  });

  it.each([false, true])('先选准备，改选是否给出意见为 %s', async (corrected) => {
    const votes: string[] = [];
    const opening = '建议刀五';
    let chats = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body)) as {
        messages: { role: string; content: string }[];
      };
      const prompt = messages
        .filter((m) => m.role === 'user')
        .map((m) => m.content)
        .join('\n');
      const voting = prompt.includes('当前需要你做出：wolf-vote 决策');
      if (voting) votes.push(prompt);
      else chats++;
      const content = JSON.stringify(
        voting
          ? { action: 'kill', target: 5, reason: '投五号' }
          : corrected && prompt.includes('上一次的 action 被拒绝')
            ? { action: 'chat', speech: opening, reason: '五号像预言家' }
            : { action: 'ready', reason: '没有补充' },
      );
      return chatResponse({ choices: [{ message: { content } }] });
    });

    const { firstNight, calls } = await playFirstNight(seed, ({ gameId }) => {
      const model = createLlmAgent({ gameId, mode: 'slaughter-side' });
      return (input) =>
        input.ctx.day === 1 && ['NIGHT_WOLF_CHAT', 'NIGHT_WOLVES'].includes(input.phase)
          ? model(input)
          : scriptedAgent(input);
    });

    expect(votes).toHaveLength(models.length);
    const speaker = models[0];
    expect(firstNight.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject(
      corrected ? [{ visibleTo: 'wolves', payload: { seat: speaker, text: opening } }] : [],
    );
    expect(firstNight.filter((e) => e.type === 'DEGRADED')).toMatchObject(
      corrected
        ? []
        : models.map((seat) => ({
            visibleTo: 'wolves',
            payload: { seat, phase: 'NIGHT_WOLF_CHAT' },
          })),
    );
    for (const vote of votes) {
      const utterances = vote.match(/<wolf_chat .*?<\/wolf_chat>/g) ?? [];
      expect(utterances).toEqual(
        corrected ? [`<wolf_chat seat="${speaker}">${opening}</wolf_chat>`] : [],
      );
    }
    const discussion = calls.slice(0, chats);
    expect(
      calls
        .slice(chats)
        .map((m) => m.seat)
        .sort(),
    ).toEqual(models);
    expect(discussion.filter((m) => m.selection === 2).map((m) => m.seat)).toEqual(
      corrected ? [speaker] : models,
    );
    for (const seat of corrected ? [speaker] : models) {
      const turn = discussion.filter((m) => m.seat === seat);
      expect(turn.slice(0, 2)).toMatchObject([
        { selection: 1, attempt: 1 },
        { selection: 2, attempt: 1, seq: turn[0]?.seq },
      ]);
      if (!corrected) expect(turn).toHaveLength(2);
    }
    if (!corrected) {
      const thoughts = firstNight.filter((e) => e.type === 'AI_THOUGHT');
      expect(
        thoughts.every(
          (e) => (e.payload as GameEventMap['AI_THOUGHT']).decisionAction === 'WOLF_VOTE',
        ),
      ).toBe(true);
    }
  });
});
