import { existsSync, readFileSync, rmSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { runCheck, SUMMARY_PATH } from './helpers/full-checks';
import { pnpm } from './helpers/run';

// 只模拟本文件的依赖，不修改真实的 dist 和 coverage。
vi.mock('node:fs', () => ({ existsSync: vi.fn(), readFileSync: vi.fn(), rmSync: vi.fn() }));
vi.mock('./helpers/run', () => ({ REPO_ROOT: '/test-only', pnpm: vi.fn() }));

describe('完整门禁的命令与产物', () => {
  it('先移除旧报告，跳过单元测试即使退出 0 也失败', async () => {
    vi.mocked(pnpm).mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' });
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw new Error('缺少报告');
    });
    const result = await runCheck('unit');
    expect(rmSync).toHaveBeenCalledWith(SUMMARY_PATH, { force: true });
    expect(rmSync).toHaveBeenCalledBefore(vi.mocked(pnpm));
    expect(pnpm).toHaveBeenCalledWith(
      [
        'exec',
        'vitest',
        'run',
        '--project',
        'unit',
        '--coverage',
        expect.stringMatching(/^--maxWorkers=[1-6]$/),
      ],
      { timeoutMs: 180_000 },
    );
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('缺少报告');
  });

  it('空报告不能靠百分比蒙混过关', async () => {
    vi.mocked(pnpm).mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' });
    const metric = { total: 0, pct: 100 };
    vi.mocked(readFileSync).mockReturnValueOnce(
      JSON.stringify({ total: { lines: metric, branches: metric } }),
    );
    expect((await runCheck('unit')).code).not.toBe(0);
  });

  it('构建跳过或缺少文件时不复用旧产物', async () => {
    vi.mocked(pnpm).mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' });
    vi.mocked(existsSync).mockReturnValue(false);
    expect((await runCheck('build')).code).not.toBe(0);
    expect(pnpm).toHaveBeenCalledWith(['build'], {
      timeoutMs: 180_000,
      env: { NODE_ENV: 'production', HOWL_FAKE_AI: '0' },
    });
    expect(rmSync).toHaveBeenCalledWith(expect.stringMatching(/dist$/), {
      recursive: true,
      force: true,
    });
  });
});
