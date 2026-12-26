import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { REPO_ROOT } from '../meta/helpers/run';

// Each fixture uses a private local repository. Keep the existing tooling timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const root = mkdtempSync(join(tmpdir(), 'howl 证据 '));
const source = join(root, '本次执行');
const copy = join(root, '同版副本');
const output = join(root, '验证输出');
const script = join(REPO_ROOT, 'scripts/review-evidence.mjs');
const sums = ' Test Files  1 passed (1)\n      Tests  2 passed (2)';
const perf = '[perf] › first-paint.spec.ts:2:1 › 首屏';
const chrome = '[chromium] › day.spec.ts:8:1 › 白天 › 发言';
const example = {
  perf: 'Listing tests:\n  ' + perf + '\nTotal: 1 test in 1 file',
  chromium: 'Listing tests:\n  ' + chrome + '\nTotal: 1 test in 1 file',
  log: [
    sums,
    ...['typecheck', 'lint', 'format:check', 'unit', 'build'].map(
      (k) => '[meta] ' + k + ' 退出码 0，用时 10ms',
    ),
    sums,
    '[meta] dist sha256 ' + 'd'.repeat(64),
    sums,
    '[verify] pnpm test · 25.1s · 0',
    '  ok 1 ' + perf + ' (50ms)',
    '  1 passed (2s)',
    '[verify] pnpm exec playwright test -c playwright.perf.config.ts · 4.2s · 0',
    '  ✓  1 ' + chrome + ' (1.2s)',
    '  1 passed (5s)',
    '[verify] pnpm test:e2e · 6.6s · 0',
  ].join('\n'),
  stderr: '',
  coverage: {
    total: {
      lines: { pct: 90, covered: 90, total: 100 },
      branches: { pct: 85, covered: 85, total: 100 },
    },
  },
};
const env = {
  ...process.env,
  PATH: root + delimiter + process.env.PATH,
  TZ: 'UTC',
  DEEPSEEK_API_KEY: 'never-write-me',
};
const api = JSON.stringify(pathToFileURL(script).href);
function call(expression: string, input: unknown, cwd = source, overrides: NodeJS.ProcessEnv = {}) {
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      'import * as api from ' +
        api +
        '; import fs from "node:fs"; const x=JSON.parse(fs.readFileSync(0,"utf8")); ' +
        expression,
    ],
    { cwd, encoding: 'utf8', input: JSON.stringify(input), env: { ...env, ...overrides } },
  );
}

function run(cwd: string, args: string[], overrides?: NodeJS.ProcessEnv) {
  return call('api.review(x, process.execPath)', args, cwd, overrides);
}
function git(cwd: string, ...args: string[]) {
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Howl Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'core.hooksPath=empty-hooks',
      ...args,
    ],
    { cwd },
  );
}
function put(cwd: string, file: string, value: string) {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), value);
}
beforeAll(() => {
  mkdirSync(source);
  git(source, 'init', '-q');
  for (const [file, value] of Object.entries({
    '.gitignore': 'node_modules/\ncoverage/\ndist/\n.env\n',
    '.gitattributes': '* text=auto eol=lf\n',
    'scripts/verify.ts': 'verify',
    'tests/meta/a.test.ts': 'meta',
    'tests/client/b.test.tsx': 'client',
    'tests/c.test.ts': 'unit',
    'package.json': '{"packageManager":"pnpm@10.33.0"}',
    'pnpm-lock.yaml': 'lock',
  }))
    put(source, file, value);
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'fixture');
  git(root, 'clone', '-q', source, copy);
  for (const cwd of [source, copy]) {
    put(cwd, 'node_modules/.pnpm/lock.yaml', 'lock');
    const portable = cwd
      .replaceAll('\\', '/')
      .replace(/^([A-Za-z]):\//, (_, drive) => '/mnt/' + drive.toLowerCase() + '/');
    put(cwd, 'node_modules/.bin/example', cwd + '\n' + portable);
  }
  // 小仓库模拟固定命令和 Chrome 可执行文件，无浏览器、无递归执行。
  const win = process.platform === 'win32';
  writeFileSync(
    join(root, win ? 'pnpm.cmd' : 'pnpm'),
    win ? '@node "%~dp0stub.cjs" %*\r\n' : '#!/bin/sh\nnode "$(dirname "$0")/stub.cjs" "$@"\n',
    { mode: 0o755 },
  );
  put(
    root,
    'stub.cjs',
    `
 const fs=require('node:fs'), example=${JSON.stringify(example)}, cmd=process.argv.slice(2).join(' ');
 if (cmd==='--version') console.log('10.33.0');
 else if(cmd==='exec playwright test -c playwright.perf.config.ts --list')console.log(example.perf);
 else if(cmd==='test:e2e --list')console.log(example.chromium);
 else if(cmd==='verify'){
   console.log(example.log);
   if(process.env.DEEPSEEK_API_KEY)throw Error('未隔离密钥');
   if(process.env.HOWL_DIAGNOSTICS!=='0')throw Error('测试不应生成私有诊断日志');
   if(process.env.PLAYWRIGHT_LIST_OMIT_TAGS!=='1')throw Error('缺少标签设置');
   for(const file of ['dist/client/index.html','dist/server/index.js','coverage/coverage-summary.json']){
    fs.mkdirSync(require('node:path').dirname(file),{recursive:true});
    fs.writeFileSync(file,JSON.stringify(example.coverage));
   }
   if(process.env.PERF_PORT==='4444') process.exit(17);
 }else throw Error(cmd);
 `,
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('按实际通过用例核对两个项目、三个 Vitest 组、独立构建和阈值', () => {
  const summarize = (input: unknown) =>
    call('console.log(JSON.stringify(api.summarize(x,[1,1,1])))', input);
  const good = summarize(example);
  expect(good.status, good.stderr).toBe(0);
  expect(good.stdout).toContain(chrome);
  const fromCwd = example.log
    .replace('day.spec.ts', ['tests', 'e2e', 'day.spec.ts'].join(sep))
    .replace('first-paint.spec.ts', ['tests', 'perf', 'first-paint.spec.ts'].join(sep));
  expect(summarize({ ...example, log: fromCwd }).status).toBe(0);
  for (const [old, replacement] of [
    [chrome, chrome + ' (retry #1)'],
    [chrome, chrome + '替换'],
    ['✓', '-'],
    ['ok 1', 'x 1'],
    ['  1 passed (5s)', '  2 passed (5s)'],
    ['25.1s · 0', '25.1s · 1'],
    ['[meta] build', '[meta] lint'],
    ['2 passed (2)', '1 passed | 1 skipped (2)'],
    [sums, ''],
    ['[meta] dist sha256', '无摘要'],
    ['ok 1 ' + perf + ' (50ms)', ''],
    ['  ✓  1', '  ✓  2 ' + chrome + ' (2s)\n  ✓  1'],
  ] as const) {
    expect(summarize({ ...example, log: example.log.replace(old, replacement) }).status, old).toBe(
      1,
    );
  }
  for (const bad of [
    { perf: '' },
    { chromium: example.chromium.replace('1 test', '2 tests') },
    { coverage: { total: {} } },
    {
      coverage: {
        total: { ...example.coverage.total, lines: { pct: 89, total: 100, covered: 89 } },
      },
    },
    { stderr: '1 flaky' },
  ]) {
    expect(summarize({ ...example, ...bad }).status).toBe(1);
  }
});

it('只在同版干净副本上核对独立生成摘要、日志、覆盖与实际输入', () => {
  const record = run(source, ['record', output]);
  expect(record.status, record.stderr).toBe(0);
  const digest = record.stdout.match(/[\da-f]{64}/)?.[0] ?? '';
  expect(digest).toHaveLength(64);
  const check = (extra?: NodeJS.ProcessEnv) => run(copy, ['check', output, digest], extra);
  const result = check();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('人工');
  expect(readFileSync(join(output, 'manifest.json'), 'utf8')).not.toContain('never-write-me');
  expect(run(copy, ['check', output]).status).toBe(1);
  expect(run(copy, ['check', output, '0'.repeat(64)]).status).toBe(1);
  expect(check({ TZ: 'Asia/Shanghai' }).status).toBe(1);
  for (const file of [
    'verify.log',
    'verify.err',
    'perf.log',
    'chromium.log',
    'coverage.json',
    'manifest.json',
  ]) {
    const path = join(output, file);
    const bytes = readFileSync(path);
    writeFileSync(path, Buffer.concat([bytes, Buffer.from(' ')]));
    expect(check().status, file).toBe(1);
    writeFileSync(path, bytes);
  }
  put(copy, 'dist/client/index.html', 'unknown');
  expect(check().status).toBe(1);
  rmSync(join(copy, 'dist'), { recursive: true });
  put(copy, 'node_modules/.pnpm/extra.js', 'modified');
  expect(check().status).toBe(1);
  rmSync(join(copy, 'node_modules/.pnpm/extra.js'));
  put(copy, 'node_modules/.pnpm/lock.yaml', 'changed');
  expect(check().status).toBe(1);
  put(copy, 'node_modules/.pnpm/lock.yaml', 'lock');
  put(copy, '.env', 'PRIVATE=never-write-me');
  const dirty = check();
  expect(dirty.status).toBe(1);
  expect(dirty.stderr).not.toContain('never-write-me');
  rmSync(join(copy, '.env'));
  git(copy, 'update-index', '--assume-unchanged', 'tests/c.test.ts');
  put(copy, 'tests/c.test.ts', 'changed');
  expect(check().status).toBe(1);
  copyFileSync(join(source, 'tests/c.test.ts'), join(copy, 'tests/c.test.ts'));
  git(copy, 'update-index', '--no-assume-unchanged', 'tests/c.test.ts');
  put(copy, 'scripts/verify.ts', 'changed');
  expect(check().status).toBe(1);
  git(copy, 'commit', '-qam', 'changed');
  expect(check().status).toBe(1);
});
it('失败的命令保留原始日志和退出码，不生成可核对摘要，不复写现有目录', () => {
  const dir = join(root, '失败');
  const fail = run(source, ['record', dir], { PERF_PORT: '4444' });
  expect(fail.status).toBe(1);
  expect(fail.stderr).toContain('17');
  expect(readFileSync(join(dir, 'verify.log'), 'utf8')).toContain(chrome);
  expect(existsSync(join(dir, 'manifest.json'))).toBe(false);
  expect(JSON.parse(readFileSync(join(dir, 'failure.json'), 'utf8'))).toContainEqual({
    command: 'pnpm verify',
    status: 17,
  });
  expect(run(source, ['record', dir]).status).toBe(1);
  expect(run(source, ['record', join(source, 'dist', 'output')]).status).toBe(1);
});
