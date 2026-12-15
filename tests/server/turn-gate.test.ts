import { describe, expect, it } from 'vitest';

import { TurnGate, turnKey } from '@server/channels/turn';

describe('CR-020 · 真人回合可操作门闸', () => {
  it('客户端 blocked 时等待；改报 ready 后才放行并记录起点', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const key = turnKey('DAY_SPEECH', 12, 1);
    gate.report(key, 'blocked');
    let started = 0;
    const waiting = gate.waitForReady(key).then((at) => {
      started = at;
      return at;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toBe(0);
    gate.report(key, 'ready');
    const at = await waiting;
    expect(at).toBeGreaterThan(0);
    expect(gate.startedAtFor(key)).toBe(at);
    expect(gate.startedAtFor(turnKey('DAY_SPEECH', 13, 1))).toBeNull();
  });

  it('没有心跳且始终 blocked 时，超时后自动放行，不把整局挂住', async () => {
    const gate = new TurnGate({ timeoutMs: 20, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 20, 1);
    gate.report(key, 'blocked');
    const at = await gate.waitForReady(key);
    expect(at).toBeGreaterThan(0);
    expect(gate.startedAtFor(key)).toBe(at);
  });

  it('已经放行后，同 key 的下一次 wait 返回同一个起点（刷新不重置计时）', async () => {
    const gate = new TurnGate({ timeoutMs: 50, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 21, 1);
    gate.report(key, 'ready');
    const first = await gate.waitForReady(key);
    const second = await gate.waitForReady(key);
    expect(second).toBe(first);
  });

  it('下一个回合的 ready 不会抹掉上一个回合已经收到的 ready', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const first = turnKey('DAY_SHERIFF_VOTE', 41, 1);
    gate.report(first, 'ready');
    gate.report(turnKey('DAY_SHERIFF_VOTE', 42, 1), 'ready');
    const at = await Promise.race([
      gate.waitForReady(first),
      new Promise<number>((resolve) => setTimeout(() => resolve(-1), 100)),
    ]);
    expect(at).toBeGreaterThan(0);
  });

  it('没有界面的旧客户端完全不报状态时，初始等待后自动放行', async () => {
    const gate = new TurnGate({
      timeoutMs: 500,
      initialTimeoutMs: 20,
      pollMs: 5,
    });
    const at = await gate.waitForReady(turnKey('DAY_SPEECH', 50, 1));
    expect(at).toBeGreaterThan(0);
  });

  it('计时开始后 blocked 会冻结起点，ready 后只补回暂停的那段', async () => {
    const gate = new TurnGate({ timeoutMs: 500, pollMs: 5 });
    const key = turnKey('DAY_SPEECH', 60, 1);
    gate.report(key, 'ready');
    await gate.waitForReady(key);
    gate.report(key, 'blocked');
    expect(gate.isBlocked(key)).toBe(true);
    const atPause = Date.now();
    const remainingAtPause = atPause - (gate.startedAtFor(key, atPause) ?? atPause);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const later = Date.now();
    expect(later - (gate.startedAtFor(key, later) ?? later)).toBe(remainingAtPause);
    gate.report(key, 'ready');
    expect(gate.isBlocked(key)).toBe(false);
    expect(Date.now() - (gate.startedAtFor(key) ?? 0)).toBeLessThanOrEqual(remainingAtPause);
  });

  it('暂停后没有 blocked 心跳超时就自动解冻，不永久停表', async () => {
    const gate = new TurnGate({ timeoutMs: 20, pollMs: 5 });
    const key = turnKey('DAY_VOTE', 70, 1);
    gate.report(key, 'ready');
    await gate.waitForReady(key);
    gate.report(key, 'blocked');
    expect(gate.isBlocked(key)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(gate.isBlocked(key)).toBe(false);
  });
});
