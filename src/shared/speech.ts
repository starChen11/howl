import type { PlayerInput } from './channels';

/** RUL-17 的默认白天发言时长；逐相位时长与覆盖以 `server/config/phase-timers.ts` 为准。 */
export const SPEECH_TIMEOUT_MS = 120_000;

/** 按 **Unicode 字符数** 计算：emoji 算一个，不是两个。 */
export function charCount(text: string): number {
  return [...text].length;
}

export function normalizeInput(input: { text: string; timedOut: boolean }): PlayerInput {
  if (!input.timedOut) {
    return input.text.trim().length === 0 ? { kind: 'skip' } : { kind: 'speak', text: input.text };
  }

  return input.text.trim().length === 0 ? { kind: 'skip' } : { kind: 'timeout', text: input.text };
}

export function remainingSeconds(input: {
  startedAt: number;
  now: number;
  timeoutMs?: number;
}): number {
  const timeout = input.timeoutMs ?? SPEECH_TIMEOUT_MS;
  const left = timeout - (input.now - input.startedAt);
  return Math.max(0, Math.ceil(left / 1000));
}
