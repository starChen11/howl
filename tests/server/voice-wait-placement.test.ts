import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * RFC-025：AI 发言绝不能等客户端语音；只有 playerAction 可以调 waitForPlayback。
 *
 * 行为测试需要把一局推到 AI 发言和真人输入两个时点，成本很高；这条源码守卫锁住
 * 调用点位置，并会随删除/新增 waitForPlayback 一起变红（评审 B5 / M-R2-2）。
 */
describe('RFC-025 · 语音门闸只拦真人输入', () => {
  it('orchestrator 只有 playerAction 一处 waitForPlayback', () => {
    const file = fileURLToPath(new URL('../../src/server/orchestrator.ts', import.meta.url));
    const source = readFileSync(file, 'utf8');
    expect(source.match(/\.waitForPlayback\(/g)).toHaveLength(1);
    const playerAction = source.indexOf('async function playerAction(');
    const wait = source.indexOf('.waitForPlayback(');
    expect(playerAction).toBeGreaterThan(0);
    expect(wait).toBeGreaterThan(playerAction);
    expect(wait - playerAction).toBeLessThan(500);
  });
});
