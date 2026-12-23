import { describe, expect, it, vi } from 'vitest';

import { prepareChecks, type Check } from './helpers/full-checks';
import { run } from './helpers/run';

const success = { code: 0, stdout: 'done', stderr: '' };

describe('完整门禁的调度与复用', () => {
  it('三条只读检查并发，每轮只构建一次、只跑一次带覆盖率的 unit', async () => {
    const calls: Check[] = [];
    const run = async (name: Check) => {
      calls.push(name);
      return success;
    };
    const pending = prepareChecks(run);
    expect(calls).toEqual(['typecheck', 'lint', 'format:check']);
    const first = await pending;
    expect(calls.slice(3).sort()).toEqual(['build', 'unit']);
    expect(first.lint).toBe(success);
    expect(first.unit).toBe(success);
    expect(first.build).toBe(success);

    await prepareChecks(run);
    expect(calls.slice(5)).toEqual(calls.slice(0, 5));
  });

  it('子进程异常或退出码非零时等其他检查结束，保留诊断并阻止后续步骤', async () => {
    const finished: Check[] = [];
    const pending = prepareChecks(async (name) => {
      if (name === 'lint') throw new Error('spawn failed');
      if (name === 'format:check') return { code: 2, stdout: 'file.ts', stderr: 'invalid' };
      await new Promise((resolve) => setImmediate(resolve));
      finished.push(name);
      return success;
    });
    await expect(pending).rejects.toThrow(
      /lint[\s\S]*spawn failed[\s\S]*format:check.*2[\s\S]*file.ts[\s\S]*invalid/,
    );
    expect(finished).toEqual(['typecheck']);
  });

  it.each(['unit', 'build'])('%s 失败时不发布成功结果', async (failed) => {
    const pending = prepareChecks(async (name) =>
      name === failed ? { ...success, code: 1, stderr: 'failed' } : success,
    );
    await expect(pending).rejects.toThrow(/failed/);
  });

  it('先报告已完成的命令和耗时，失败输出只报告一次', async () => {
    const report = vi.fn();
    const pending = prepareChecks(async (name) => {
      if (name === 'typecheck') return { ...success, code: 1, stderr: 'diagnostic' };
      await new Promise((resolve) => setImmediate(resolve));
      expect(report).toHaveBeenCalledWith(
        'typecheck',
        expect.objectContaining({ stderr: 'diagnostic' }),
        expect.any(Number),
      );
      return success;
    }, report);
    await expect(pending).rejects.toThrow(/typecheck/);
    await expect(pending).rejects.not.toThrow(/diagnostic/);
    expect(report).toHaveBeenCalledTimes(3);
  });

  it('挂起的命令超时后仍按失败报告', async () => {
    const result = await run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      timeoutMs: 250,
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('250ms');
  }, 10_000);
});
