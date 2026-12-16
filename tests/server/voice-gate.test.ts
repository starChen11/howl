import { afterEach, describe, expect, it, vi } from 'vitest';

import { VoiceGate } from '@server/channels/voice';

afterEach(() => {
  vi.useRealTimers();
});

describe('RFC-025 · VoiceGate', () => {
  it('关闭语音时立即放行', async () => {
    const gate = new VoiceGate();
    gate.status('off');
    await expect(gate.waitForPlayback()).resolves.toBe(false);
  });

  it('心跳期间保持等待，played 后放行', async () => {
    vi.useFakeTimers();
    const gate = new VoiceGate();
    gate.status('playing', 1);
    const waiting = gate.waitForPlayback();
    let settled = false;
    void waiting.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await Promise.resolve();
    expect(settled).toBe(false);
    gate.status('playing', 1);
    // 跨过最初的 15 秒截止线；只有心跳真的续期了，这里才会继续 pending。
    await vi.advanceTimersByTimeAsync(11_000);
    await Promise.resolve();
    expect(settled).toBe(false);
    gate.status('played', 1);
    await expect(waiting).resolves.toBe(true);
  });

  it('15 秒没有心跳自动放行', async () => {
    vi.useFakeTimers();
    const gate = new VoiceGate();
    gate.status('playing', 1);
    const waiting = gate.waitForPlayback();
    await vi.advanceTimersByTimeAsync(16_000);
    await expect(waiting).resolves.toBe(true);
  });

  it('先静默超过 15 秒再进入等待时会立即按超时放行，不重置计时', async () => {
    vi.useFakeTimers();
    const gate = new VoiceGate();
    gate.status('playing', 1);
    await vi.advanceTimersByTimeAsync(16_000);
    await expect(gate.waitForPlayback()).resolves.toBe(true);
  });
});
