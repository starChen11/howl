import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { runGame } from '@server/orchestrator';
import { modelAgent, table } from '../orchestrator-decision-table';

beforeEach(() => {
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

describe.each([true, false])('C-456 · 8 号开场是否发过言 %s', (opening) => {
  it.each([false, true])(
    '8 号跟聊提议刀七后是否中断 %s，4 号都应听到并表态一次',
    async (restart) => {
      const { deps, start } = await table('NIGHT_WOLF_CHAT', 1);
      const stop = new Error('模拟玩家改口后的循环中断');
      const readers: number[] = [];
      let reads = 0,
        stopped = false;
      const run = () => {
        const agent = modelAgent(deps.gameId, ({ ctx, seq }) => {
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
          readers.push(seq);
          return { action: 'chat', speech: '同意七', reason: '同意队友的新提议' };
        });
        return runGame({
          ...deps,
          wolfAiReady: 'model',
          wolfChatMs: 10000,
          async decide(input) {
            if (!stopped && restart && callsOf(deps.gameId).length === 4) throw stop;
            return agent(input);
          },
          input: {
            async read() {
              if (++reads === 1) return { kind: 'speak', text: '刀六' };
              if (Date.now() >= start + 10000) throw new Error('到期仍等待');
              vi.setSystemTime(start + (reads === 2 ? 200 : 10000));
              return { kind: 'timeout', text: '' };
            },
            close() {},
          },
        });
      };
      if (restart) {
        await expect(run()).rejects.toBe(stop);
        stopped = true;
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
        '同意七',
      ]);
      const keys = callsOf(deps.gameId).map((c) => [c.seat, c.seq].join('/'));
      expect(new Set(keys).size).toBe(keys.length);
      expect(record.events.some((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toBe(false);
      expect(record.events.at(-1)).toMatchObject({
        type: 'PHASE_CHANGED',
        ts: start + 10000,
        payload: { to: 'NIGHT_WOLVES' },
      });
    },
  );
});
