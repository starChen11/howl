import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { collectTypeScriptFiles, findFilesContaining } from '../helpers/source-scan';

import { check } from './helpers/check';
import { readCoverage } from './helpers/full-checks';
import type { RunResult } from './helpers/run';

/**
 * AC-14：`src/engine/` 的行覆盖率 ≥ 90%、分支覆盖率 ≥ 85%（`TEST-2`）。
 *
 * 完整门禁和 AC-1 共用本轮带覆盖率的单元测试。定向验证时也要先生成本轮报告。
 *
 * `TEST-2` 还要求「不得用忽略注释排除未测分支」——所以这里同时扫一遍引擎源码，确认没有
 * `c8 ignore` / `v8 ignore` / `istanbul ignore`。
 */

const ENGINE_SRC = fileURLToPath(new URL('../../src/engine', import.meta.url));

describe('AC-14 · 引擎覆盖率门禁', () => {
  let pending: Promise<RunResult> | undefined;
  function coverage(): Promise<RunResult> {
    return (pending ??= check('unit'));
  }

  it('带 --coverage 跑 unit project 时退出码为 0（阈值由 vitest.config.ts 判定）', async () => {
    const result = await coverage();

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
  });

  it('覆盖率报告里的行 / 分支数字达到 90 / 85', async () => {
    const result = await coverage();
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    const total = readCoverage();
    expect(total.lines.pct).toBeGreaterThanOrEqual(90);
    expect(total.branches.pct).toBeGreaterThanOrEqual(85);
  });

  it('引擎源码里没有覆盖率忽略注释（TEST-2 明令禁止）——递归扫描，含子目录', () => {
    // 评审 B1 / N12：原来硬编码 9 个顶层文件名，RFC-003 一加子目录就漏。
    const files = collectTypeScriptFiles(ENGINE_SRC);
    const offenders = ['c8 ignore', 'v8 ignore', 'istanbul ignore'].flatMap((marker) =>
      findFilesContaining(files, marker).map((file) => `${file} 含 ${marker}`),
    );

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThanOrEqual(9);
  });
});
