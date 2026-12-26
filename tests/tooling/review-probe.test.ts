import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { REPO_ROOT } from '../meta/helpers/run';

// Each fixture uses a private local repository. Keep the existing tooling timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const script = join(REPO_ROOT, 'scripts/review-probe.mjs');
const probe = {
  title: '裁决+[1]',
  line: 12,
  error: 'expected +0 to be 1',
  find: 'keep',
  replace: 'remove',
};
const file = 'tests/meta/check.test.ts';
const result = {
  title: probe.title,
  fullName: probe.title,
  status: 'passed',
  failureMessages: [] as string[],
};
const fail = {
  ...result,
  status: 'failed',
  failureMessages: ['AssertionError: expected +0 to be 1\n at ' + file + ':12:3'],
};
const plan = { source: 'scripts/target.mjs', test: file, project: 'meta', cases: [probe] };

// Check actual Vitest JSON handling through the same ES module as the CLI.
function invoke(action: string, data: unknown) {
  const code = `import * as api from './scripts/review-probe.mjs';
 import fs from 'node:fs';
 const args = JSON.parse(fs.readFileSync(0,'utf8'));
 console.log(JSON.stringify(api.${action}(...args)))`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    input: JSON.stringify(data),
  });
}

function report(rows: (typeof result)[], pass = false) {
  return {
    success: pass,
    numFailedTests: rows.filter((x) => x.status === 'failed').length,
    numPassedTests: rows.filter((x) => x.status === 'passed').length,
    testResults: [{ name: join(REPO_ROOT, file), assertionResults: rows }],
  };
}

describe('独立定向探针', () => {
  it('校验明确来源、唯一替换、测试归属与非空断言', () => {
    const good = invoke('prepareCase', [plan, probe, 'keep']);
    expect(good.status, good.stderr).toBe(0);
    expect(good.stdout).toContain('remove');
    for (const bad of [
      { source: '../scripts/trick.mjs' },
      { source: '.env' },
      { test: 'tests/meta/../x.test.ts' },
      { project: 'other' },
    ]) {
      expect(invoke('prepareCase', [{ ...plan, ...bad }, probe, 'keep']).status).toBe(1);
    }
    for (const bad of [
      { title: '' },
      { error: '' },
      { line: 0 },
      { hits: 0 },
      { replace: 'keep' },
      { find: '' },
    ]) {
      expect(invoke('prepareCase', [plan, { ...probe, ...bad }, 'keep']).status).toBe(1);
    }
    for (const src of ['missing', 'keep keep'])
      expect(invoke('prepareCase', [plan, probe, src]).status).toBe(1);
  });
  it('以精确测试名、失败原因和断言行认定红灯，保留重名参数化用例', () => {
    const good = invoke('validateRun', [plan, report([fail, result]), 1, probe]);
    expect(good.status, good.stderr).toBe(0);
    expect(invoke('validateRun', [plan, report([result], true), 0, null]).status).toBe(0);
    expect(
      invoke('validateRun', [plan, report([fail, fail]), 1, { ...probe, hits: 2 }]).status,
    ).toBe(0);
    expect(
      invoke('validateRun', [plan, report([fail, result]), 1, { ...probe, hits: 2 }]).status,
    ).toBe(1);
    for (const [data, code] of [
      [report([fail, fail]), 1],
      [
        report([
          {
            ...fail,
            failureMessages: ['AssertionError: expected +0 to be 10 at ' + file + ':12:3'],
          },
        ]),
        1,
      ],
      [report([]), 1],
      [
        {
          ...report([fail]),
          testResults: [{ ...report([fail]).testResults[0], message: 'afterAll failed' }],
        },
        1,
      ],
      [report([result], true), 0],
      [report([fail]), 2],
      [report([{ ...fail, title: '相似裁决+[1]' }]), 1],
      [
        report([
          {
            ...fail,
            failureMessages: ['AssertionError: expected +0 to be 1 at ' + file + ':120:3'],
          },
        ]),
        1,
      ],
      [
        report([{ ...fail, failureMessages: ['Error: expected +0 to be 1 at ' + file + ':12:3'] }]),
        1,
      ],
      [report([{ ...fail, failureMessages: ['AssertionError: other at ' + file + ':12:3'] }]), 1],
      [report([fail, { ...fail, title: '无关' }]), 1],
      [{ ...report([fail]), numFailedTests: 2 }, 1],
      [{ ...report([fail]), testResults: [] }, 1],
    ])
      expect(invoke('validateRun', [plan, data, code, probe]).status).toBe(1);
  });
  it('禁止在原件写入，无参数非零退出', () => {
    const before = readFileSync(script);
    expect(() =>
      execFileSync(process.execPath, [script], { cwd: REPO_ROOT, stdio: 'pipe' }),
    ).toThrow();
    expect(readFileSync(script)).toEqual(before);
  });
});
