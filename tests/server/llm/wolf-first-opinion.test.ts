import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { createLlmAgent } from '@server/ai/agent';
import { DEFAULT_PHASE_TIMERS } from '@server/config/phase-timers';
import { decide, type DecideInput } from '@server/llm/client';
import { API_KEY_ENV } from '@server/llm/config';
import type { Decision } from '@server/llm/schema';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from '../orchestrator-decision-table';
import { chatResponse } from './client-fixture';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const model = { wolfAiReady: 'model', phaseTimers: DEFAULT_PHASE_TIMERS } as const;
const opinion = { action: 'chat', speech: '建议刀五', reason: '五号可能是预言家' } as const;
const ready = { action: 'ready', reason: '同意刀五' } as const;
const invalid: Decision[] = [
  { action: 'ready', reason: '未听意见就准备' },
  { action: 'chat', speech: ' \t ', reason: '空白' },
  { action: 'chat', speech: ' '.repeat(500) + '刀五', reason: '截断后空白' },
];

/** 在 SDK 实际发出的用户消息里核实开场要求、反馈和已采纳的队友原话。 */
function observeRequests(
  gameId: string,
  answer: (request: DecideInput, messages: string[]) => Decision | Response,
) {
  return createLlmAgent({
    gameId,
    mode: 'slaughter-side',
    decideFn: (config, request) =>
      decide(
        {
          ...config,
          async fetchImpl(_url, init) {
            const { messages } = JSON.parse(String(init?.body)) as {
              messages: { role: string; content: string }[];
            };
            const response = answer(
              request,
              messages.filter((m) => m.role === 'user').map((m) => m.content),
            );
            if (response instanceof Response) return response;
            return chatResponse({ choices: [{ message: { content: JSON.stringify(response) } }] });
          },
        },
        request,
      ),
  });
}

describe('C-459 · 本夜第一条模型意见', () => {
  it.each(invalid)('$reason，同轮改选，队友读到采纳的意见再投票', async (first) => {
    const { deps, state, start } = await table('NIGHT_WOLF_CHAT', 2);
    const seen: number[] = [];
    const voters: number[] = [];
    const decide = observeRequests(deps.gameId, ({ ctx, selection, seq }, messages) => {
      const seat = ctx.self.seat;
      if (seat === 1 && seq === state.seq) {
        if (selection === 2) return opinion;
        vi.setSystemTime(start + 500);
        return first;
      }
      const informed = messages.some((m) => m.includes('<wolf_chat seat="1">建议刀五</wolf_chat>'));
      if (ctx.pending === 'wolf-vote') {
        if (informed) voters.push(seat);
        return { action: 'kill', target: 5, reason: '按讨论投票' };
      }
      if (informed && seat !== 1) seen.push(seat);
      return ready;
    });
    const { record } = await runGame({ ...deps, ...model, decide, maxSteps: 4 });
    const { events } = record;
    expect(events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject([
      { visibleTo: 'wolves', payload: { seat: 1, text: opinion.speech } },
    ]);
    expect(callsOf(deps.gameId).filter((m) => m.seq === state.seq)).toMatchObject([
      { seat: 1, selection: 1, attempt: 1 },
      { seat: 1, selection: 2, attempt: 1 },
    ]);
    expect(new Set(seen)).toEqual(new Set([4, 8]));
    expect(voters.sort()).toEqual([1, 4, 8]);
    expect(events.filter((e) => e.type === 'WOLF_VOTE_CAST')).toMatchObject(
      [1, 4, 8].map(() => ({ payload: { target: 5, confirmed: true } })),
    );
    expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
    const thoughts = events.filter((e) => e.type === 'AI_THOUGHT');
    expect(thoughts[0]).toMatchObject({
      visibleTo: 'self:1',
      payload: { decisionAction: 'WOLF_CHAT', reason: opinion.reason },
    });
    expect(thoughts.map((e) => (e.payload as GameEventMap['AI_THOUGHT']).reason)).not.toContain(
      first.reason,
    );
  });

  it('三狼始终只准备，每席两选一次私密故障，不编造开场或动机', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 2);
    const decide = modelAgent(deps.gameId, () => ready);
    const { record } = await runGame({ ...deps, ...model, decide });
    const { events } = record;
    expect(events.filter((e) => e.type === 'DEGRADED')).toMatchObject(
      [1, 4, 8].map((seat) => ({
        visibleTo: 'wolves',
        payload: { seat, phase: 'NIGHT_WOLF_CHAT' },
      })),
    );
    const calls = callsOf(deps.gameId);
    for (const seat of [1, 4, 8]) {
      const attempts = calls.filter((m) => m.seat === seat);
      expect(attempts).toMatchObject([
        { selection: 1, attempt: 1 },
        { selection: 2, attempt: 1, seq: attempts[0]?.seq },
      ]);
    }
    expect(events.filter((e) => e.type === 'WOLF_CHAT_POSTED' || e.type === 'AI_THOUGHT')).toEqual(
      [],
    );
    expect(events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  });

  it('1 号的空白和准备均被拒，4 号接着改选成功，不再为开场追问 1 号', async () => {
    const { deps } = await table('NIGHT_WOLF_CHAT', 2);
    const decide = modelAgent(deps.gameId, ({ ctx, selection }) => {
      if (ctx.self.seat === 1 && selection === 1)
        return { action: 'chat', speech: '  ', reason: '未采纳' };
      return selection === 2 && ctx.self.seat === 4 ? opinion : ready;
    });
    const { record } = await runGame({ ...deps, ...model, decide });
    const { events } = record;
    expect(events.filter((e) => e.type === 'DEGRADED')).toMatchObject([
      { visibleTo: 'wolves', payload: { seat: 1 } },
    ]);
    expect(events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject([
      { payload: { seat: 4, text: opinion.speech } },
    ]);
    const calls = callsOf(deps.gameId);
    expect(calls.filter((m) => m.seat === 1)).toHaveLength(2);
    expect(calls.filter((m) => m.selection === 2).map((m) => m.seat)).toEqual([1, 4]);
    expect(events.some((e) => e.type === 'AI_THOUGHT' && e.visibleTo === 'self:1')).toBe(false);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  });

  it('1 号的开场故障已经落盘，恢复后从 4 号继续征求意见', async () => {
    const { deps, state, start } = await table('NIGHT_WOLF_CHAT', 2);
    const game = await deps.registry.getGame(deps.gameId);
    if (!game) throw new Error('对局丢失');
    await deps.registry.appendEvents(game, [
      {
        gameId: deps.gameId,
        type: 'DEGRADED',
        ts: start,
        seq: state.seq + 1,
        visibleTo: 'wolves',
        payload: { seat: 1, reason: 'chat-timeout-or-error', phase: 'NIGHT_WOLF_CHAT' },
      },
    ]);
    const decide = modelAgent(deps.gameId, ({ selection }) => (selection === 2 ? opinion : ready));
    const { record } = await runGame({ ...deps, ...model, decide });
    expect(callsOf(deps.gameId).map((m) => m.seat)).not.toContain(1);
    expect(record.events.filter((e) => e.type === 'DEGRADED')).toHaveLength(1);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject([
      { payload: { seat: 4, text: opinion.speech } },
    ]);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  });

  it.each([false, true])('故障恢复后只响应未读消息，8 号等待期间玩家改口为 %s', async (changed) => {
    const { deps, play, start } = await table('NIGHT_WOLF_CHAT', 1);
    await play({ type: 'WOLF_CHAT', seat: 1, text: '先刀六', ts: start });
    // 两名队友都读过第一句。第二句若有，发生在 8 号取投影之后、故障落盘之前。
    const stop = new Error('中断讨论');
    const first = modelAgent(deps.gameId, () => ready);
    await expect(
      runGame({
        ...deps,
        ...model,
        async decide(input) {
          if (callsOf(deps.gameId).length === 4) throw stop;
          if (changed && input.seat === 8) {
            const game = await deps.registry.getGame(deps.gameId);
            if (!game) throw new Error('对局丢失');
            const result = await deps.registry.submit(
              deps.session,
              game,
              { type: 'WOLF_CHAT', seat: 1, text: '改刀五', ts: Date.now() },
              deps.registry.stateOf(game).seq,
            );
            if (!result.ok) throw new Error(result.code);
          }
          return first(input);
        },
        input: {
          async read() {
            throw stop;
          },
          close() {},
        },
      }),
    ).rejects.toBe(stop);
    expect(callsOf(deps.gameId).map((m) => m.seat)).toEqual([4, 4, 8, 8]);

    const readers: number[] = [];
    const decide = modelAgent(deps.gameId, ({ ctx, selection }) => {
      const read = ctx.privateEvents.some(
        (e) =>
          e.type === 'WOLF_CHAT_POSTED' &&
          (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text === '改刀五',
      );
      if (read) readers.push(ctx.self.seat);
      return selection === 2 ? opinion : ready;
    });
    const { record } = await runGame({ ...deps, ...model, decide });
    expect(
      callsOf(deps.gameId)
        .slice(4)
        .map((m) => m.seat),
    ).toEqual(readers);
    expect(new Set(readers)).toEqual(new Set(changed ? [4, 8] : []));
    expect(record.events.filter((e) => e.type === 'DEGRADED')).toHaveLength(2);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toHaveLength(
      changed ? 3 : 1,
    );
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  });

  it.each([1, 4] as const)(
    '恢复时 %i 号已发同一句话，只有队友的发言能满足开场要求',
    async (seat) => {
      const { deps, play, start } = await table('NIGHT_WOLF_CHAT', 1);
      await play({ type: 'WOLF_CHAT', seat, text: opinion.speech, ts: start });
      vi.setSystemTime(start + 30_000);
      await play({ type: 'WOLF_READY', seat: 1, ts: Date.now() });
      const decide = modelAgent(deps.gameId, ({ selection }) =>
        selection === 2 ? opinion : ready,
      );
      const { record } = await runGame({ ...deps, ...model, decide });
      const { events } = record;
      expect(
        callsOf(deps.gameId)
          .filter((m) => m.selection === 2)
          .map((m) => m.seat),
      ).toEqual(seat === 1 ? [4] : []);
      expect(events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject(
        (seat === 1 ? [1, 4] : [4]).map((author) => ({
          payload: { seat: author, text: opinion.speech },
        })),
      );
      expect(events.filter((e) => e.type === 'WOLF_READY_MARKED')).toMatchObject(
        [1, 4, 8].map((author) => ({ payload: { seat: author } })),
      );
      expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toEqual([]);
      expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    },
  );

  it('首夜意见不能代替次夜开场，同一席同一句话在次夜可再次采纳', async () => {
    const { deps, state, play, start: ts } = await table('NIGHT_WOLF_CHAT', 2);
    await play({ type: 'WOLF_CHAT', seat: 1, text: opinion.speech, ts });
    for (const seat of [1, 4, 8] as const) await play({ type: 'WOLF_READY', seat, ts });
    for (const seat of [1, 4, 8] as const)
      await play({ type: 'WOLF_VOTE', seat, target: 'abstain', ts });
    const seer = state.seats.find((s) => s.role === 'seer');
    const witch = state.seats.find((s) => s.role === 'witch');
    if (!seer || !witch) throw new Error('缺少神职');
    await play({ type: 'SEER_CHECK', seat: seer.seat, target: 1, ts });
    await play({ type: 'WITCH_ACT', seat: witch.seat, potion: 'none', ts });
    vi.setSystemTime(ts + 45_000);
    await play({ type: 'SELF_EXPOSE', seat: 4, ts: Date.now() });
    const decide = modelAgent(deps.gameId, ({ selection }) => (selection === 2 ? opinion : ready));
    const { record } = await runGame({ ...deps, ...model, decide });
    expect(callsOf(deps.gameId).filter((m) => m.selection === 2)).toMatchObject([
      { seat: 1, day: 2 },
    ]);
    expect(record.events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject(
      [ts, ts + 45_000].map((at) => ({ ts: at, payload: { seat: 1, text: opinion.speech } })),
    );
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
  });
});

describe('C-459 · 发给模型的开场要求、改选反馈和时限', () => {
  it.each([
    { chatMs: 10_000, arrived: 3_999, accepted: true },
    { chatMs: 10_000, arrived: 4_000, accepted: false },
    { chatMs: 2_000, arrived: 2_000, accepted: false },
  ])(
    '限流重试后直接准备，改选在 $arrived 毫秒返回，采纳为 $accepted',
    async ({ chatMs, arrived, accepted }) => {
      const { deps, start, state } = await table('NIGHT_WOLF_CHAT', 2);
      const sent: string[][] = [];
      const deadlines: (number | undefined)[] = [];
      const agent = observeRequests(deps.gameId, (request, messages) => {
        if (request.seq === state.seq && request.ctx.self.seat === 1) {
          sent.push(messages);
          deadlines.push(request.deadlineAt);
          if (sent.length === 1) {
            vi.setSystemTime(start + 500);
            return chatResponse({}, 429);
          }
          vi.setSystemTime(start + (sent.length === 2 ? 1_500 : arrived));
          if (request.selection === 2) return opinion;
        } else if (request.ctx.self.seat === 4 && !accepted && request.instruction === undefined) {
          return { action: 'chat', speech: '改刀六', reason: '换个目标' };
        }
        return ready;
      });
      const { record } = await runGame({ ...deps, ...model, decide: agent, wolfChatMs: chatMs });
      const deadline = start + Math.min(chatMs, 4_000);
      expect(deadlines).toEqual([deadline, deadline, deadline]);
      expect(callsOf(deps.gameId).filter((m) => m.seq === state.seq && m.seat === 1)).toMatchObject(
        [
          { selection: 1, attempt: 1, failure: 'RATE_LIMITED' },
          { selection: 1, attempt: 2, ok: true },
          { selection: 2, attempt: 1, ...(accepted ? { ok: true } : { failure: 'TIMEOUT' }) },
        ],
      );
      for (const prompt of sent) {
        const opening = prompt[0];
        expect(opening).toMatch(/(?:意见|建议|刀口).*chat.*speech/);
        expect(opening).not.toContain('或输出 action=ready');
      }
      // 限流和第一次选择共耗时 1.5 秒。提示用阶段剩余秒数，不能用模型的 4 秒预算。
      expect(sent[2]?.[0]).toContain(
        chatMs === 2_000 ? '本轮狼队讨论剩余 1 秒' : '本轮狼队讨论剩余 9 秒',
      );
      expect(sent[2]?.at(-1)).toMatch(/被拒绝.*chat.*speech/);
      const { events } = record;
      expect(events.filter((e) => e.type === 'DEGRADED')).toMatchObject(
        accepted ? [] : [{ visibleTo: 'wolves', payload: { seat: 1 } }],
      );
      expect(events.filter((e) => e.type === 'WOLF_CHAT_POSTED')).toMatchObject(
        accepted
          ? [{ payload: { seat: 1, text: opinion.speech } }]
          : chatMs === arrived
            ? []
            : [{ payload: { seat: 4, text: '改刀六' } }],
      );
      if (!accepted)
        expect(events.some((e) => e.type === 'AI_THOUGHT' && e.visibleTo === 'self:1')).toBe(false);
      const transition = events.find((e) => e.type === 'PHASE_CHANGED');
      expect(transition).toMatchObject({ ts: start + arrived, payload: { to: 'NIGHT_WOLVES' } });
    },
  );
});
