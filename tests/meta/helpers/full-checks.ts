import { existsSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

import { pnpm, REPO_ROOT, type RunResult } from './run';

const STATIC = ['typecheck', 'lint', 'format:check'] as const;
export type Check = (typeof STATIC)[number] | 'build' | 'unit';
export type CheckResults = Record<Check, RunResult>;
export const SUMMARY_PATH = join(REPO_ROOT, 'coverage', 'coverage-summary.json');

interface CoverageMetric {
  total: number;
  pct: number;
}

export function readCoverage(): { lines: CoverageMetric; branches: CoverageMetric } {
  const summary = JSON.parse(readFileSync(SUMMARY_PATH, 'utf8')) as {
    total: { lines: CoverageMetric; branches: CoverageMetric };
  };
  const { lines, branches } = summary.total;
  if (!(lines.total > 0 && branches.total > 0)) throw new Error('单元测试未生成有效的覆盖率报告');
  return summary.total;
}

export async function runCheck(name: Check): Promise<RunResult> {
  const options = { timeoutMs: 180_000 };
  if (name === 'unit') {
    // 即使命令被误改成只退出 0，也不能拿上次的覆盖率报告通过门禁。
    rmSync(SUMMARY_PATH, { force: true });
  }
  if (name === 'build') {
    // AC-13 / N2：先清空产物，避免错误 outDir 被上次的 dist/server/index.js 掩盖。
    const dist = join(REPO_ROOT, 'dist');
    rmSync(dist, { recursive: true, force: true });
    if (existsSync(dist)) throw new Error('构建前未能清空 dist');
  }
  // unit 包含真实的短时超时断言，留出余量，避免在高核机器上一次开满。
  const workers = Math.min(6, Math.max(1, availableParallelism() - 1));
  const args =
    name === 'unit'
      ? ['exec', 'vitest', 'run', '--project', 'unit', '--coverage', `--maxWorkers=${workers}`]
      : [name];
  // Vitest 会设置 NODE_ENV=test。供启动检查和首屏测量的产物必须与独立生产构建一致。
  const result = await pnpm(
    args,
    name === 'build' ? { ...options, env: { NODE_ENV: 'production', HOWL_FAKE_AI: '0' } } : options,
  );
  if (result.code !== 0) return result;
  try {
    if (name === 'unit') readCoverage();
    if (name === 'build') {
      for (const file of ['dist/client/index.html', 'dist/server/index.js']) {
        if (!existsSync(join(REPO_ROOT, file))) throw new Error(`缺少 ${file}`);
      }
    }
  } catch (error) {
    return { ...result, code: -1, stderr: `${result.stderr}\n${String(error)}` };
  }
  return result;
}

/** 等同组任务全部结束再报错，避免遗留子进程与下一次验证竞争。 */
export async function prepareChecks(
  run: (name: Check) => Promise<RunResult> = runCheck,
  report?: (name: Check, result: RunResult, elapsedMs: number) => void,
): Promise<CheckResults> {
  async function checked(name: Check): Promise<RunResult> {
    const start = performance.now();
    let result: RunResult;
    try {
      result = await run(name);
    } catch (error) {
      result = { code: -1, stdout: '', stderr: String(error) };
    }
    report?.(name, result, Math.round(performance.now() - start));
    if (result.code !== 0) {
      const detail = report ? '' : `\n${result.stdout}\n${result.stderr}`;
      throw new Error(`${name} 退出码 ${result.code}${detail}`);
    }
    return result;
  }

  const results = await Promise.allSettled(STATIC.map(checked));
  const [typecheck, lint, format] = results;
  if (
    typecheck?.status !== 'fulfilled' ||
    lint?.status !== 'fulfilled' ||
    format?.status !== 'fulfilled'
  ) {
    const errors = results.flatMap((entry) =>
      entry.status === 'rejected' ? [String(entry.reason)] : [],
    );
    throw new Error(errors.join('\n') || '静态检查结果不完整');
  }
  const unit = await checked('unit');
  const build = await checked('build');
  return {
    typecheck: typecheck.value,
    lint: lint.value,
    'format:check': format.value,
    unit,
    build,
  };
}
