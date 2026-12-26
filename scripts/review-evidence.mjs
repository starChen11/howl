#!/usr/bin/env node
// record 在干净副本亲跑固定命令。check 只核对来源独立给出的摘要、原件和本地清单。
import { closeSync, existsSync, mkdirSync, openSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal, stripVTControlCharacters } from 'node:util';
import {
  digest,
  inputs,
  outside,
  pnpm,
  readFile,
  requireEvidence,
  tree,
} from './review-evidence-inputs.mjs';

const PERF = 'exec playwright test -c playwright.perf.config.ts';
const COMMANDS = { perf: PERF + ' --list', chromium: 'test:e2e --list', verify: 'verify' };
const HASH = /^[a-f0-9]{64}$/;
const clean = (raw) => stripVTControlCharacters(raw).replaceAll('\r', '');
const rejectProblems = (raw) =>
  requireEvidence(
    !/\b(?:skipped|failed|flaky|retried|retry|retries|interrupted|todo)\b|did not run/i.test(raw),
    '有失败、重试、跳过或未运行项',
  );

function list(project, raw) {
  const text = clean(raw);
  rejectProblems(text);
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(' › '));
  const total = [...text.matchAll(/^Total: (\d+) tests? in (\d+) files?$/gm)];
  const files = new Set(rows.map((row) => row.split(' › ')[1].split(':')[0]));
  requireEvidence(
    rows.length > 0 &&
      rows.length === new Set(rows).size &&
      rows.every((row) => row.startsWith('[' + project + '] › ') && /:\d+:\d+ › .+/.test(row)) &&
      total.length === 1 &&
      Number(total[0][1]) === rows.length &&
      Number(total[0][2]) === files.size,
    project + ' 清单不完整',
  );
  return rows.sort();
}

function actual(project, raw, logs) {
  const expected = list(project, raw);
  const rows = logs
    .split('\n')
    .filter((line) => line.includes(' › '))
    .map((line) => {
      const match = line.match(/^\s*(?:ok|✓)\s+(\d+) (\[.+\] › .+) \([\d.]+(?:ms|s|m|h)\)$/);
      requireEvidence(match, project + ' 实跑用例结果异常');
      // --list 以 testDir 为基准，实跑以仓库为基准。标签由 list reporter 隐去。
      const folder = project === 'perf' ? 'perf' : 'e2e';
      return match[2].replace(
        '[' + project + '] › tests' + sep + folder + sep,
        '[' + project + '] › ',
      );
    })
    .sort();
  const totals = [...logs.matchAll(/^\s*(\d+) passed \(.+\)$/gm)];
  requireEvidence(
    totals.length === 1 && Number(totals[0][1]) === rows.length && equal(rows, expected),
    project + ' 实跑与清单不符',
  );
  return rows;
}

export function summarize({ perf, chromium, log, stderr, coverage }, files) {
  const text = clean(log);
  rejectProblems(text + '\n' + clean(stderr));
  const steps = [...text.matchAll(/^\[verify\] pnpm (.+) · [\d.]+s · (.+)$/gm)];
  requireEvidence(
    equal(
      steps.map((m) => [m[1], m[2]]),
      ['test', PERF, 'test:e2e'].map((c) => [c, '0']),
    ),
    'verify 步骤缺失或退出异常',
  );
  const unit = text.slice(0, steps[0].index);
  const checks = [...unit.matchAll(/^\[meta\] (\S+) 退出码 (-?\d+)，/gm)];
  requireEvidence(
    equal(checks.map((m) => m[1]).sort(), ['build', 'format:check', 'lint', 'typecheck', 'unit']) &&
      checks.every((m) => m[2] === '0'),
    '工程检查缺失或失败',
  );
  const builds = [...unit.matchAll(/^\[meta\] dist sha256 (.+)$/gm)];
  requireEvidence(builds.length === 1 && HASH.test(builds[0][1]), '缺少首屏构建摘要');
  const summary = (label) =>
    unit
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.startsWith(label + ' '))
      .map((s) => {
        const m = s
          .slice(label.length)
          .trim()
          .match(/^([1-9]\d*) passed \(\1\)$/);
        requireEvidence(m, 'Vitest 实跑结果不完整');
        return Number(m[1]);
      });
  const tests = summary('Tests');
  requireEvidence(
    equal(summary('Test Files'), files) && tests.length === 3,
    'Vitest 三组或文件数不匹配',
  );
  for (const [name, min] of [
    ['lines', 90],
    ['branches', 85],
  ]) {
    const metric = coverage.total[name];
    requireEvidence(
      metric &&
        Number.isFinite(metric.pct) &&
        metric.pct >= min &&
        metric.pct <= 100 &&
        Number.isSafeInteger(metric.total) &&
        Number.isSafeInteger(metric.covered) &&
        metric.total > 0 &&
        Math.abs(metric.pct - (100 * metric.covered) / metric.total) < 0.011 &&
        metric.covered <= metric.total &&
        metric.covered * 100 >= min * metric.total,
      '覆盖率不达标',
    );
  }
  return {
    tests,
    coverage: coverage.total,
    perfDist: builds[0][1],
    perf: actual('perf', perf, text.slice(steps[0].index, steps[1].index)),
    chromium: actual('chromium', chromium, text.slice(steps[1].index, steps[2].index)),
  };
}

function record(dir) {
  const commands = [];
  for (const [name, cmd] of Object.entries(COMMANDS)) {
    const out = openSync(join(dir, name + '.log'), 'wx');
    const err = openSync(join(dir, name + '.err'), 'wx');
    let result;
    try {
      result = pnpm(cmd.split(' '), ['ignore', out, err]);
    } finally {
      closeSync(out);
      closeSync(err);
    }
    commands.push({ command: 'pnpm ' + cmd, status: result.status });
    if (result.status !== 0)
      writeFileSync(join(dir, 'failure.json'), JSON.stringify(commands), { flag: 'wx' });
    requireEvidence(
      result.status === 0,
      'pnpm ' +
        cmd +
        ' 退出 ' +
        (result.status ?? result.signal ?? '异常') +
        '，原始日志保留在证据目录',
    );
  }
  writeFileSync(join(dir, 'coverage.json'), readFile('coverage/coverage-summary.json'), {
    flag: 'wx',
  });
  for (const path of ['dist/client/index.html', 'dist/server/index.js'])
    requireEvidence(readFile(path).length, '空的端到端构建入口');
  return { commands, dist: tree('dist'), time: new Date().toISOString() };
}

function inspect(dir, run, source) {
  requireEvidence(
    equal(
      run.commands,
      Object.values(COMMANDS).map((cmd) => ({ command: 'pnpm ' + cmd, status: 0 })),
    ) &&
      HASH.test(run.dist) &&
      Number.isFinite(Date.parse(run.time)),
    '命令、退出或产物记录异常',
  );
  const raw = {};
  function load(name) {
    const bytes = readFile(join(dir, name));
    raw[name] = digest(bytes);
    return bytes.toString();
  }
  const result = summarize(
    {
      log: load('verify.log'),
      stderr: load('verify.err'),
      coverage: JSON.parse(load('coverage.json')),
      perf: load('perf.log'),
      chromium: load('chromium.log'),
    },
    source.files,
  );
  for (const project of ['perf', 'chromium']) rejectProblems(clean(load(project + '.err')));
  return { run, source, raw, result };
}

export function review(args, chrome) {
  const [mode, path, expected] = args;
  const creating = mode === 'record';
  requireEvidence(
    path &&
      (creating ? args.length === 2 : mode === 'check' && args.length === 3 && HASH.test(expected)),
    '用法 record <仓库外新目录> 或 check <证据目录> <独立取得的可信 SHA-256>',
  );
  const dir = join(realpathSync.native(dirname(resolve(path))), basename(resolve(path)));
  requireEvidence(outside(realpathSync.native('.'), dir), '证据必须位于仓库外');
  const manifest = join(dir, 'manifest.json');
  if (creating) {
    const source = inputs(chrome);
    mkdirSync(dir, { mode: 0o700 });
    const run = record(dir);
    requireEvidence(equal(source, inputs(chrome)), '执行期间输入或环境改变');
    const value = inspect(dir, run, source);
    const bytes = JSON.stringify(value, null, 2) + '\n';
    writeFileSync(manifest, bytes, { flag: 'wx' });
    console.log('独立保存 SHA-256 ' + digest(bytes));
    return;
  }
  const bytes = readFile(manifest);
  requireEvidence(digest(bytes) === expected, '与可信摘要不符');
  const value = JSON.parse(bytes);
  requireEvidence(equal(inspect(dir, value.run, value.source), value), '原始记录与摘要不符');
  const source = inputs(chrome);
  requireEvidence(equal(source, value.source), '版本、输入或环境不符');
  for (const project of ['perf', 'chromium']) {
    const current = pnpm(COMMANDS[project].split(' '));
    requireEvidence(
      current.status === 0 && equal(list(project, current.stdout), value.result[project]),
      '当前 Chrome 清单不符',
    );
  }
  requireEvidence(equal(source, inputs(chrome)), '清单收集期间输入或环境改变');
  if (existsSync('dist')) {
    const local = tree('dist');
    requireEvidence(
      local === value.run.dist || local === value.result.perfDist,
      '本地构建与记录不符',
    );
  }
  console.log('证据一致，仍须人工核实来源、轮次、适用范围和断言。');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    review(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
