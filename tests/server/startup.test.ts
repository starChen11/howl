import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

/**
 * RFC-021 AC5（C-291）：非法阶段计时配置必须在启动入口、监听端口之前让进程失败。
 *
 * 直接起真实入口进程，而不是只调 `loadPhaseTimers`：这样才能锁住「启动路径确实调用了它」。
 * 若入口漏掉校验，进程会正常监听并活到超时，`code` 不是 1。
 */
const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

interface StartupFailure {
  code?: number | string | null;
  killed?: boolean;
  stderr?: string;
}

async function spawnEntry(env: NodeJS.ProcessEnv): Promise<StartupFailure & { exited: boolean }> {
  try {
    await run(process.execPath, [TSX_CLI, join(ROOT, 'src', 'server', 'index.ts')], {
      cwd: ROOT,
      env: { ...process.env, PORT: '0', HOWL_FAKE_AI: '1', ...env },
      timeout: 30_000,
    });
    return { exited: false };
  } catch (error) {
    return { exited: true, ...(error as StartupFailure) };
  }
}

describe('RFC-021 AC5 · 非法 env 在启动入口 fail fast', () => {
  it.each([
    ['HOWL_DAY_SPEECH_MS', 'abc'],
    ['HOWL_SEER_MS', '0'],
    ['HOWL_SHERIFF_SIGNUP_MS', '-5'],
  ])(
    '%s=%s 时进程非零退出并指出变量名',
    async (name, value) => {
      const failure = await spawnEntry({ [name]: value });
      expect(failure.exited).toBe(true);
      expect(failure.killed).not.toBe(true);
      expect(failure.code).toBe(1);
      expect(failure.stderr).toContain(name);
    },
    40_000,
  );
});
