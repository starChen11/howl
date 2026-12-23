import { expect, it, vi } from 'vitest';

import { scriptedAgent } from '@server/ai/agent';
import { turnKey } from '@server/channels/turn';
import { runGame } from '@server/orchestrator';
import { votingGame } from '../fixtures/day-vote';

it.each([
  ['自曝', '后播报'],
  ['自曝', '先播报'],
  ['警下投票', '后播报'],
  ['警下投票', '先播报'],
] as const)('%s 后结束旧等待，不读输入也不覆盖下一轮起点（%s）', async (action, order) => {
  // AI 同时完成退水后，编排器会在同一步开始等待 1 号投票。
  const election = action === '警下投票';
  const { app, api, channels, gameId, state, host } = await votingGame(
    1,
    election ? 'DAY_SHERIFF_WITHDRAW' : 'DAY_VOTE',
  );
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  const { input, output } = channels.forGame(gameId);
  const turnGate = channels.turnFor(gameId);
  const voiceGate = channels.voiceFor(gameId);
  const read = vi.spyOn(input, 'read');
  const wait = vi.spyOn(turnGate, 'waitForReady');
  const phase = election ? 'DAY_SHERIFF_VOTE' : 'DAY_VOTE';
  const key = turnKey(phase, 1, 1);
  const next = election ? turnKey('DAY_SPEECH', 1, 1) : turnKey('NIGHT_WOLF_CHAT', 2, 7);
  const done = vi.fn();
  if (order === '先播报') await api.voiceStatus(gameId, 'playing', 1);
  const step = runGame({
    ...host,
    decide: scriptedAgent,
    input,
    output,
    turnGate,
    voiceGate,
    maxSteps: 1,
  }).then(done);
  try {
    await vi.advanceTimersByTimeAsync(150);
    if (order === '后播报') expect(wait.mock.calls[0]?.[0]).toBe(key);
    else expect(wait).not.toHaveBeenCalled();
    const { view, version } = await api.game(gameId);
    expect(view.phase).toBe(phase);
    await api.voiceStatus(gameId, 'playing', 1);
    await api.turnStatus(gameId, 'blocked');
    await vi.advanceTimersByTimeAsync(300);
    expect(read).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    if (election) {
      const target = view.legalTargets.find((item) => typeof item === 'number');
      if (typeof target !== 'number') throw new Error('警下没有候选');
      await api.submit(gameId, {
        expectedVersion: version,
        action: { type: 'SHERIFF_VOTE', seat: 1, target, ts: Date.now() },
      });
      expect((await state()).sheriffVotes).toContainEqual({ seat: 1, target });
    } else {
      const submitted = await api.submit(gameId, {
        expectedVersion: version,
        action: { type: 'SELF_EXPOSE', seat: 1, ts: Date.now() },
      });
      expect(submitted.ok).toBe(true);
      expect((await state()).phase).toBe('NIGHT_WOLF_CHAT');
      if (order === '后播报') await api.voiceStatus(gameId, 'played');
    }
    await vi.advanceTimersByTimeAsync(200);
    expect.soft(done).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    // 退出这次等待不能把其他回合也静音或清队列。
    if (order === '先播报') {
      const released = vi.fn();
      const another = voiceGate.waitForPlayback().then(released);
      await vi.advanceTimersByTimeAsync(250);
      expect(released).not.toHaveBeenCalled();
      await api.voiceStatus(gameId, 'played');
      await another;
      expect(released).toHaveBeenCalledWith(true);
    } else if (election) {
      await api.voiceStatus(gameId, 'played');
    }
    turnGate.report(next, 'ready');
    const start = await turnGate.waitForReady(next);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(done).toHaveBeenCalledOnce();
    expect.soft(read).not.toHaveBeenCalled();
    expect.soft(turnGate.startedAtFor(key)).toBeNull();
    expect(turnGate.startedAtFor(next)).toBe(start);
  } finally {
    voiceGate.status('off');
    turnGate.report(key, 'ready');
    await vi.advanceTimersByTimeAsync(200);
    input.submit('');
    await vi.advanceTimersByTimeAsync(200);
    await step;
    vi.useRealTimers();
    await app.close();
  }
});
