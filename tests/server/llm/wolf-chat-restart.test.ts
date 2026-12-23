import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Action } from '@shared/actions';
import type { GameEventMap } from '@shared/events';
import { TurnGate, turnKey } from '@server/channels/turn';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', '4000');
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

type Deps = Awaited<ReturnType<typeof table>>['deps'];

/** 仅一次异常。重进仍走原 registry.submit，写后中断时动机尚未入账。 */
function stopAtSubmit(deps: Deps, stop: Error, match: (action: Action) => boolean, after = false) {
  const { registry } = deps;
  const original = registry.submit.bind(registry);
  const spy = vi.spyOn(registry, 'submit').mockImplementation(async (...args) => {
    if (!match(args[2])) return original(...args);
    spy.mockRestore();
    if (after) await original(...args);
    throw stop;
  });
}

describe.each([4, 8])('C-462 · %i 号准备后跟聊', (actor) => {
  it.each(['连续', '提交前', '提交后', '再次改口', '到期'])(
    'C-462 · 两名队友均已准备，玩家改口后仍能跟聊（%s）',
    async (edge) => {
      const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
      const stop = new Error('跟聊中断');
      let reads = 0;
      const run = () =>
        runGame({
          ...deps,
          wolfAiReady: 'model',
          wolfChatMs: 40000,
          decide: modelAgent(deps.gameId, ({ ctx }) => {
            const chat = ctx.privateEvents
              .filter((e) => e.type === 'WOLF_CHAT_POSTED')
              .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
            if (!chat.includes('也刀五')) return { action: 'chat', speech: '刀五', reason: '开场' };
            if (ctx.self.seat === actor && chat.includes('改刀六')) {
              const text = chat.includes('改刀九') ? '同意九' : '同意六';
              return { action: 'chat', speech: text, reason: text };
            }
            return { action: 'ready', reason: '准备' };
          }),
          input: {
            async read() {
              reads++;
              if (reads === 1) {
                vi.setSystemTime(start + 1000);
                return { kind: 'speak', text: '也刀五' };
              }
              if (reads === 3) {
                const game = await deps.registry.getGame(deps.gameId);
                if (!game) throw new Error('缺对局');
                expect(deps.registry.stateOf(game).wolfReady).toEqual([4, 8]);
                vi.setSystemTime(start + 17000);
                return { kind: 'speak', text: '改刀六' };
              }
              vi.setSystemTime(start + (reads === 2 ? 16000 : 40000));
              return { kind: 'timeout', text: '' };
            },
            close() {},
          },
        });
      if (edge !== '连续') {
        stopAtSubmit(
          deps,
          stop,
          (a) => a.type === 'WOLF_CHAT' && a.text === '同意六',
          edge === '提交后',
        );
        await expect(run()).rejects.toBe(stop);
        vi.setSystemTime(start + (edge === '到期' ? 21000 : 17500));
        if (edge === '再次改口') {
          const game = await deps.registry.getGame(deps.gameId);
          if (!game) throw new Error('缺对局');
          const result = await deps.registry.submit(
            deps.session,
            game,
            { type: 'WOLF_CHAT', seat: 1, text: '改刀九', ts: Date.now() },
            10,
          );
          expect(result.ok).toBe(true);
        }
      }
      const { record } = await run();
      const expected = edge === '到期' ? [] : [edge === '再次改口' ? '同意九' : '同意六'];
      const lines = record.events
        .filter((e) => e.type === 'WOLF_CHAT_POSTED')
        .map((e) => e.payload as GameEventMap['WOLF_CHAT_POSTED'])
        .filter((p) => p.seat === actor)
        .map((p) => p.text);
      expect(lines).toEqual(['刀五', ...expected]);
      const reasons = record.events
        .filter((e) => e.type === 'AI_THOUGHT')
        .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).reason)
        .filter((r) => r.startsWith('同意'));
      expect(reasons).toEqual(edge === '提交后' ? [] : expected);
      expect(record.events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
      expect(record.events.some((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toBe(false);
      expect(callsOf(deps.gameId).filter((c) => c.seat === actor && c.seq === 10)).toHaveLength(1);
      expect(record.events.at(-1)).toMatchObject({
        ts: start + 40000,
        payload: { to: 'NIGHT_WOLVES' },
      });
    },
  );
});

describe.each([true, false])('C-456、C-462 · 8 号开场是否发过言 %s', (opening) => {
  it.each(['连续', '读取前', '提交前', '提交后', '提交前玩家改口'])(
    '8 号跟聊提议刀七，4 号应听到并按最新消息表态一次（%s）',
    async (restart) => {
      const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
      const turnGate = new TurnGate();
      turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, 1), 'ready');
      const stop = new Error('模拟玩家改口后的循环中断');
      const changed = restart === '提交前玩家改口';
      if (changed || restart === '提交前' || restart === '提交后')
        stopAtSubmit(
          deps,
          stop,
          (a) => a.type === 'WOLF_CHAT' && a.seat === 4 && a.text === '同意七',
          restart === '提交后',
        );
      const readers: number[] = [];
      const requests: string[] = [];
      let reads = 0,
        stopped = false;
      const run = () => {
        const agent = modelAgent(deps.gameId, ({ ctx, seq }) => {
          requests.push(`${ctx.self.seat}/${seq}`);
          const texts = ctx.privateEvents
            .filter((e) => e.type === 'WOLF_CHAT_POSTED')
            .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
          if (!texts.includes('刀六')) {
            if (ctx.self.seat === 8 && !opening) return { action: 'ready', reason: '暂时同意' };
            return { action: 'chat', speech: '刀五', reason: '开场' };
          }
          if (ctx.self.seat === 8) return { action: 'chat', speech: '刀七', reason: '改口' };
          if (!texts.includes('刀七'))
            return { action: 'chat', speech: '刀三', reason: '其他目标' };
          if (texts.includes('改刀九'))
            return { action: 'chat', speech: '同意九', reason: '听取玩家改口' };
          readers.push(seq);
          return { action: 'chat', speech: '同意七', reason: '同意队友的新提议' };
        });
        return runGame({
          ...deps,
          turnGate,
          wolfAiReady: 'model',
          wolfChatMs: 10000,
          async decide(input) {
            if (!stopped && restart === '读取前' && callsOf(deps.gameId).length === 4) throw stop;
            return agent(input);
          },
          input: {
            async read() {
              if (++reads === 1) return { kind: 'speak', text: '刀六' };
              if (Date.now() >= start + 10000) throw new Error('到期仍等待');
              // 两次正常轮询分别送达 8 号的改口和 4 号的答复。再到截止点。
              vi.setSystemTime(reads <= 3 ? Date.now() + 200 : start + 10000);
              return { kind: 'timeout', text: '' };
            },
            close() {},
          },
        });
      };
      if (restart !== '连续') {
        await expect(run()).rejects.toBe(stop);
        stopped = true;
        vi.setSystemTime(start + 500);
        if (changed) {
          const game = await deps.registry.getGame(deps.gameId);
          if (!game) throw new Error('对局丢失');
          const result = await deps.registry.submit(
            deps.session,
            game,
            { type: 'WOLF_CHAT', seat: 1, ts: Date.now(), text: '改刀九' },
            deps.registry.stateOf(game).seq,
          );
          expect(result.ok).toBe(true);
        }
      }
      const { record } = await run();
      expect(readers).toEqual([opening ? 10 : 8]);
      const messages = record.events
        .filter((e) => e.type === 'WOLF_CHAT_POSTED')
        .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
      expect(messages).toEqual([
        '刀五',
        ...(opening ? ['刀五'] : []),
        '刀六',
        '刀三',
        '刀七',
        ...(changed ? ['改刀九', '同意九'] : ['同意七']),
      ]);
      const keys = callsOf(deps.gameId).map((c) => [c.seat, c.seq].join('/'));
      expect(keys).toEqual(requests);
      expect(new Set(keys).size).toBe(keys.length);
      const read = opening ? 10 : 8;
      const last = read + (restart === '提交后' ? 1 : 2) + Number(changed);
      expect(keys).toEqual([
        '4/1',
        '8/3',
        `4/${read - 4}`,
        `8/${read - 2}`,
        `4/${read}`,
        ...(changed ? [`4/${read + 1}`] : []),
        `8/${last}`,
      ]);
      expect(callsOf(deps.gameId).every((c) => c.ok && c.selection === 1 && c.attempt === 1)).toBe(
        true,
      );
      const reasons = record.events
        .filter((e) => e.type === 'AI_THOUGHT')
        .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).reason);
      expect(reasons.filter((reason) => reason === '同意队友的新提议')).toHaveLength(
        restart === '提交后' || changed ? 0 : 1,
      );
      expect(reasons.filter((reason) => reason === '听取玩家改口')).toHaveLength(Number(changed));
      expect(reasons.filter((reason) => reason === '改口')).toHaveLength(1);
      expect(record.events.some((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toBe(false);
      expect(record.events.at(-1)).toMatchObject({
        type: 'PHASE_CHANGED',
        ts: start + 10000,
        payload: { to: 'NIGHT_WOLVES' },
      });
    },
  );
});

it.each(['连续', '开场', '收尾发言', '收尾准备', '收尾同文'])(
  'C-462 · 全 AI 狼队保留已答的发言或准备（%s）',
  async (edge) => {
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 2);
    const stop = new Error('写入前中断');
    const opening = '先刀五';
    const final = '改刀七';
    const requests: string[] = [];
    const run = () =>
      runGame({
        ...deps,
        wolfAiReady: 'model',
        wolfChatMs: 10000,
        decide: modelAgent(deps.gameId, ({ ctx, seq }) => {
          requests.push(`${ctx.self.seat}/${seq}`);
          if (ctx.self.seat === 1) {
            if (seq === 1) return { action: 'chat', speech: opening, reason: '开场提议' };
            if (edge === '收尾发言') return { action: 'chat', speech: final, reason: '改变主意' };
            if (edge === '收尾同文')
              return { action: 'chat', speech: opening, reason: '同文不入账' };
          }
          return { action: 'ready', reason: '认可' };
        }),
      });
    if (edge !== '连续') {
      stopAtSubmit(deps, stop, (a) => {
        if (edge === '开场' || edge === '收尾发言')
          return (
            a.type === 'WOLF_CHAT' && a.seat === 1 && a.text === (edge === '开场' ? opening : final)
          );
        return a.type === 'WOLF_READY' && a.seat === 1;
      });
      await expect(run()).rejects.toBe(stop);
      vi.setSystemTime(start + 100);
    }
    const { record } = await run();
    const { events } = record;
    expect(
      events
        .filter((e) => e.type === 'WOLF_CHAT_POSTED')
        .map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text),
    ).toEqual([opening, ...(edge === '收尾发言' ? [final] : [])]);
    expect(events.filter((e) => e.type === 'WOLF_READY_MARKED')).toHaveLength(3);
    expect(events.filter((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toHaveLength(0);
    expect(deps.registry.stateOf(record).phase).toBe('NIGHT_WOLVES');
    const thoughts = events
      .filter((e) => e.type === 'AI_THOUGHT')
      .map((e) => e.payload as GameEventMap['AI_THOUGHT']);
    const closing =
      edge === '收尾发言'
        ? [[1, 'WOLF_CHAT', '改变主意']]
        : edge === '收尾同文'
          ? []
          : [[1, 'WOLF_READY', '认可']];
    expect(thoughts.map((t) => [t.seat, t.decisionAction, t.reason])).toEqual([
      [1, 'WOLF_CHAT', '开场提议'],
      ...closing,
      [4, 'WOLF_READY', '认可'],
      [8, 'WOLF_READY', '认可'],
    ]);
    const calls = callsOf(deps.gameId);
    expect(calls.map((c) => `${c.seat}/${c.seq}`)).toEqual(requests);
    expect(calls.map((c) => c.seat)).toEqual([1, 4, 8, 1, 4, 8]);
    expect(calls.every((c) => c.ok && c.selection === 1 && c.attempt === 1)).toBe(true);
    expect(new Set(calls.map((c) => [c.seat, c.seq].join('/'))).size).toBe(calls.length);
  },
);

it.each([
  ['原模型时限前一毫秒', 10000, 3999, true, 0],
  ['原模型时限到点', 10000, 4000, false, 0],
  ['讨论阶段到点', 1000, 1000, false, 0],
  ['写入时模型到期', 10000, 3999, false, 4],
  ['写入时阶段到期', 1000, 999, false, 4],
  ['写入后模型到期', 10000, 3999, true, 5],
  ['写入后阶段到期', 1000, 999, true, 5],
] as const)(
  'C-462 · %s重进，延长模型配置也不重开原预算',
  async (_when, wolfChatMs, restartAt, valid, tick) => {
    const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
    const turnGate = new TurnGate();
    turnGate.report(turnKey('NIGHT_WOLF_CHAT', 1, 1), 'ready');
    const stop = new Error('4 号开场提交前中断');
    stopAtSubmit(deps, stop, (a) => a.type === 'WOLF_CHAT' && a.seat === 4);
    const deadline = start + Math.min(wolfChatMs, 4000);
    let clockReads = 0;
    let resumed = false;
    const run = () =>
      runGame({
        ...deps,
        turnGate,
        now() {
          // 依次读取本夜起点、待交原话、讨论余量和提交时刻。下一次读时钟已到期。
          if (resumed && ++clockReads === tick) vi.setSystemTime(deadline);
          return Date.now();
        },
        wolfAiReady: 'model',
        wolfChatMs,
        decide: modelAgent(deps.gameId, ({ ctx }) =>
          ctx.self.seat === 4
            ? { action: 'chat', speech: '先刀五', reason: '开场依据' }
            : { action: 'chat', speech: '刀三', reason: '另一建议' },
        ),
        input: {
          async read() {
            if (Date.now() >= start + wolfChatMs) throw new Error('到期仍等待');
            vi.setSystemTime(start + wolfChatMs);
            return { kind: 'timeout', text: '' };
          },
          close() {},
        },
      });
    await expect(run()).rejects.toBe(stop);
    expect(callsOf(deps.gameId)).toMatchObject([
      { seat: 4, seq: 1, selection: 1, attempt: 1, ok: true },
    ]);
    vi.stubEnv('LLM_TIMEOUT_MS', '15000');
    vi.setSystemTime(start + restartAt);
    resumed = true;
    const { record } = await run();
    const { events } = record;
    const first = events.filter(
      (e) =>
        e.type === 'WOLF_CHAT_POSTED' && (e.payload as GameEventMap['WOLF_CHAT_POSTED']).seat === 4,
    );
    expect(first.map((e) => e.ts)).toEqual(valid ? [deadline - 1] : []);
    const messages = events
      .filter((e) => e.type === 'WOLF_CHAT_POSTED')
      .map((e) => e.payload as GameEventMap['WOLF_CHAT_POSTED']);
    expect(messages.filter((m) => m.seat === 4).map((m) => m.text)).toEqual(
      valid ? ['先刀五'] : [],
    );
    const reasons = events
      .filter((e) => e.type === 'AI_THOUGHT')
      .map((e) => (e.payload as GameEventMap['AI_THOUGHT']).reason);
    expect(reasons.filter((reason) => reason === '开场依据')).toHaveLength(Number(valid));
    expect(callsOf(deps.gameId).filter((c) => c.seat === 4)).toHaveLength(1);
    expect(events.filter((e) => e.type === 'WOLF_READY_MARKED').map((e) => e.ts)).toEqual(
      Array(3).fill(start + wolfChatMs),
    );
    expect(events.at(-1)).toMatchObject({
      type: 'PHASE_CHANGED',
      ts: start + wolfChatMs,
      payload: { to: 'NIGHT_WOLVES' },
    });
  },
);
