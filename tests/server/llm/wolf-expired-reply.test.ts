import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameEventMap } from '@shared/events';
import { buildEventTimes } from '@client/app-helpers';
import { fallbackNotices } from '@client/degradation';
import { decisionOutcomeReport, degradationStateFor } from '@server/ai/decision-outcome';
import { API_KEY_ENV } from '@server/llm/config';
import { callsOf, resetUsage } from '@server/llm/usage';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import type { GameRecord } from '@server/store/game-registry';
import { committedMessages } from '@server/stream/committed';

import * as f from './wolf-ready-reentry-fixture';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(f.FIXED_START);
  vi.stubEnv(API_KEY_ENV, 'local-test');
  vi.stubEnv('HOWL_DIAGNOSTICS', '0');
  vi.stubEnv('HOWL_FAKE_AI', '0');
  vi.stubEnv('LLM_TIMEOUT_MS', String(f.MODEL_TIMEOUT_MS));
  vi.stubEnv('LLM_MAX_RETRIES', '1');
  vi.stubEnv('HOWL_WOLF_CHAT_MS', String(f.WOLF_CHAT_MS));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetUsage();
});

const PHASE = 'NIGHT_WOLF_CHAT';
const OLD_CHATS = [f.OPENING_SPEECH, f.FIRST_PLAYER_CHAT, f.FOLLOWUP_SPEECH];
const byType = (r: GameRecord, type: string) => r.events.filter((e) => e.type === type);
const chatsOf = (r: GameRecord) =>
  byType(r, 'WOLF_CHAT_POSTED').map((e) => (e.payload as GameEventMap['WOLF_CHAT_POSTED']).text);
const readySeats = (r: GameRecord) =>
  byType(r, 'WOLF_READY_MARKED')
    .map((e) => (e.payload as GameEventMap['WOLF_READY_MARKED']).seat)
    .sort((a, b) => a - b);
const chat = (text: string) => ({ type: 'WOLF_CHAT', seat: f.PLAYER_SEAT, text, ts: Date.now() });

const CASES = [
  { label: '3999ms 对照不误报', delayMs: 3_999, expired: false },
  { label: '4000ms 恰到期可重议并留旧故障', delayMs: 4_000, expired: true },
  { label: '4001ms 刚到期可重议并留旧故障', delayMs: 4_001, expired: true },
] as const;

describe('CR-032 · 狼 1 发话 15s 后 4 号最终意见提交前中断，到期后新发言', () => {
  it.each(CASES)('$label', async ({ delayMs, expired }) => {
    const h = await f.createWolfReadyReentryHarness('continuous');
    const seat = f.ACTOR_SEAT;
    const player = f.PLAYER_SEAT;
    try {
      await h.markTurnReady();
      await h.play();
      await h.postAction(chat(f.FIRST_PLAYER_CHAT));
      expect(callsOf(h.gameId).map((c) => c.seat)).toEqual([4, 8, 4, 8]);

      const stop = new Error('四号最终意见提交前中断');
      let crashHits = 0;
      const original = h.registry.submit.bind(h.registry);
      const spy = vi.spyOn(h.registry, 'submit').mockImplementation(async (...args) => {
        const a = args[2];
        if (a.type === 'WOLF_CHAT' && a.seat === seat && a.text === f.FORBIDDEN_SPEECH) {
          spy.mockRestore();
          crashHits += 1;
          throw stop;
        }
        return original(...args);
      });
      h.markResumed();

      await vi.advanceTimersByTimeAsync(f.QUIET_WAIT_MS);
      const at = f.FIXED_START + f.QUIET_WAIT_MS;
      expect([Date.now(), crashHits, h.hungCount(), h.isRunning()]).toEqual([at, 1, 0, false]);
      expect(h.loopErrors()).toEqual([['[game-loop] 推进失败', h.gameId, stop]]);

      const mid = await h.getRecord();
      const { phase, seq } = h.registry.stateOf(mid);
      const midCalls = callsOf(h.gameId);
      const oldCall = midCalls[4];
      expect(phase).toBe(PHASE);
      expect([byType(mid, 'DEGRADED'), readySeats(mid), chatsOf(mid)]).toEqual([[], [], OLD_CHATS]);
      expect(midCalls.map((c) => c.seat)).toEqual([4, 8, 4, 8, 4]);
      expect(oldCall).toMatchObject({ seat, seq, ok: true, attempt: 1, selection: 1 });

      await vi.advanceTimersByTimeAsync(delayMs);
      await h.postAction(chat(f.SECOND_PLAYER_CHAT));
      await h.play();
      expect([h.isRunning(), readySeats(await h.getRecord())]).toEqual([true, []]);
      await h.postAction({ type: 'WOLF_READY', seat: player, ts: Date.now() });

      const record = await h.getRecord();
      const state = h.registry.stateOf(record);
      const calls = callsOf(h.gameId);
      expect([h.isRunning(), crashHits, h.loopErrors().length]).toEqual([false, 1, 1]);
      expect(state.phase).toBe('NIGHT_WOLVES');
      expect([byType(record, 'REJECTED'), readySeats(record)]).toEqual([[], [1, 4, 8]]);
      expect(calls.map((c) => c.seat)).toEqual([4, 8, 4, 8, 4, 4, 8, 4, 8]);
      expect(chatsOf(record)).toEqual([...OLD_CHATS, f.SECOND_PLAYER_CHAT, f.REDISCUSS_SPEECH]);
      const thoughts = byType(record, 'AI_THOUGHT').map(
        (e) => e.payload as GameEventMap['AI_THOUGHT'],
      );
      expect(thoughts.map((t) => [t.seat, t.decisionAction, t.reason])).toEqual([
        [4, 'WOLF_CHAT', f.OPENING_REASON],
        [4, 'WOLF_CHAT', f.FOLLOWUP_REASON],
        [4, 'WOLF_CHAT', f.REDISCUSS_REASON],
        [4, 'WOLF_READY', '重议后准备'],
        [8, 'WOLF_READY', '8号最终准备'],
      ]);

      const faults = byType(record, 'DEGRADED');
      const degraded = (record.decisionOutcomes ?? []).filter(
        (e) => e.seat === seat && e.phase === PHASE && e.status === 'degraded',
      );
      const rows = decisionOutcomeReport(h.gameId, record).filter((r) => r.seat === seat);

      if (expired) {
        const faultSeq = faults[0]?.seq;
        const payload = { seat, phase: PHASE, reason: 'timeout' };
        expect(faults).toMatchObject([{ visibleTo: 'wolves', ts: at + delayMs, payload }]);
        const base = { decisionSeq: oldCall?.seq, seat, day: 1, phase: PHASE, reason: 'timeout' };
        const shared = { ...base, status: 'degraded', degradedSeq: faultSeq, flags: ['fallback'] };
        expect(degraded).toMatchObject([{ ...shared, visibleTo: 'wolves' }]);
        expect([rows.length, rows.some((r) => r.unknown)]).toEqual([5, false]);
        const oldRow = rows.find((r) => r.decisionSeq === oldCall?.seq);
        expect(oldRow).toMatchObject({ ...shared, fallback: true, unknown: false });
        expect(oldRow?.attempts).toMatchObject([{ selection: 1, attempt: 1, ok: true }]);
        await f.assertAuthorizedFaultViews(h, record, { faultSeq, totalCalls: calls.length });
      } else {
        const degradedRows = rows.filter((r) => r.status === 'degraded');
        expect([faults, degraded, degradedRows]).toEqual([[], [], []]);
        expect(committedMessages(record, state).filter((m) => m.type === 'degraded')).toEqual([]);
        const deg = degradationStateFor(record, player, state);
        expect(deg).toEqual({ consecutive: 0, total: 0, warned: false });
        const { view } = await h.getView();
        expect(fallbackNotices(view, buildEventTimes(view), null)).toEqual([]);
        const opts = { gameId: h.gameId, seed: 3, finishedAt: Date.now(), playerSeat: player };
        const snap = buildReplaySnapshot(state, record.events, { ...opts, aiMode: 'model' });
        expect([snap.degraded, snap.usage?.calls]).toEqual([[], calls.length]);
        expect(JSON.stringify(snap)).not.toMatch(/违规改刀九|不应出现的新刀口/);
      }
    } finally {
      await h.app.close();
    }
  });
});
