import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { REPO_ROOT } from '../meta/helpers/run';

// Each fixture uses a private local repository. Keep the existing tooling timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'howl 沙盒 ')));
const source = join(temp, '原件');
const script = join(REPO_ROOT, 'scripts/review-sandbox.mjs');
const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
const text = '彼此隔离\n';
const file = '同名 文件.txt';
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' });
const run = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
const invoke = (...args: string[]) => run(source, script, ...args);
const checkProbe = (cwd: string) =>
  run(
    cwd,
    '--input-type=module',
    '-e',
    'import { assertProbeSandbox } from ' +
      JSON.stringify(pathToFileURL(script).href) +
      '; assertProbeSandbox()',
  );
type Session = {
  root: string;
  source: string;
  head: string;
  probe: string;
  full: string;
  outputsSha256?: string;
};
function success(...args: string[]): Session {
  const result = invoke(...args);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Session;
}
function reject(...args: string[]) {
  const result = invoke(...args);
  expect(result.status, result.stdout).toBe(1);
  expect(result.stderr).not.toMatch(/MODULE_NOT_FOUND|fixture-private-value/);
}

beforeAll(() => {
  mkdirSync(source);
  git(source, 'init', '-q');
  writeFileSync(join(source, '.gitignore'), '.env\nnode_modules/\ndist/\n');
  writeFileSync(join(source, '.gitattributes'), '* text=auto eol=lf\n*.bin binary\n');
  writeFileSync(join(source, file), text);
  writeFileSync(join(source, 'data.bin'), Buffer.from([0, 255, 128]));
  git(source, 'add', '.');
  git(
    source,
    '-c',
    'user.name=Howl',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgSign=false',
    '-c',
    'core.hooksPath=empty-hooks',
    'commit',
    '-qm',
    'fixture',
  );
});
afterAll(() => rmSync(temp, { recursive: true }));

it('拒绝非根目录、非法参数、脏原件与索引隐藏的字节差异', () => {
  reject('prepare', '0');
  reject('prepare', '2', 'extra');
  const inner = join(source, 'empty');
  mkdirSync(inner);
  expect(run(inner, script, 'prepare').status).toBe(1);
  rmdirSync(inner);
  const draft = join(source, 'draft');
  writeFileSync(draft, 'fixture-private-value');
  reject('prepare');
  unlinkSync(draft);
  git(source, 'update-index', '--assume-unchanged', '--', file);
  writeFileSync(join(source, file), 'fixture-private-value');
  reject('prepare');
  writeFileSync(join(source, file), text);
  git(source, 'update-index', '--no-assume-unchanged', '--', file);
  expect(git(source, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
});

it('双副本按角色使用，任何一处有差异都不能撤下另一份，撤下后无目录或登记', () => {
  const before = readFileSync(join(source, '.git', 'index'));
  const { root, full, probe, head } = success('prepare', '2');
  expect(head).toBe(git(source, 'rev-parse', 'HEAD').trim());
  expect(probe).not.toBe(full);
  expect(checkProbe(probe).status).toBe(0);
  expect(checkProbe(full).status).toBe(1);
  expect(checkProbe(source).status).toBe(1);
  expect(run(probe, script, 'cleanup', root).status).toBe(1);
  reject('prepare');
  reject('cleanup', source);
  git(source, 'worktree', 'lock', full);
  reject('cleanup', root);
  expect(existsSync(probe)).toBe(true);
  git(source, 'worktree', 'unlock', full);
  writeFileSync(join(source, file), 'fixture-private-value');
  reject('verify', root);
  expect(checkProbe(probe).status).toBe(1);
  writeFileSync(join(source, file), text);
  writeFileSync(join(full, 'data.bin'), Buffer.from([0, 255, 129]));
  git(full, 'add', 'data.bin');
  reject('cleanup', root);
  expect(existsSync(probe)).toBe(true);
  writeFileSync(join(full, 'data.bin'), Buffer.from([0, 255, 128]));
  git(full, 'add', 'data.bin');
  writeFileSync(join(probe, file), text.replace('\n', '\r\n'));
  reject('verify', root);
  writeFileSync(join(probe, file), text);
  success('verify', root);
  success('cleanup', root);
  expect(existsSync(root)).toBe(false);
  expect(readFileSync(join(source, '.git', 'index'))).toEqual(before);
  expect(git(source, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  reject('cleanup', root);
});

it('未知文件、忽略文件、空目录、硬链接和外部联接均保留现场', () => {
  const { root, probe } = success('prepare');
  for (const path of [join(root, 'other'), join(probe, 'other'), join(probe, '.env')]) {
    writeFileSync(path, 'fixture-private-value');
    reject('cleanup', root);
    expect(readFileSync(path, 'utf8')).toBe('fixture-private-value');
    unlinkSync(path);
  }
  const extra = join(probe, 'empty');
  mkdirSync(extra);
  reject('cleanup', root);
  rmdirSync(extra);
  const target = join(probe, file);
  unlinkSync(target);
  linkSync(join(source, file), target);
  expect(checkProbe(probe).status).toBe(1);
  reject('cleanup', root);
  unlinkSync(target);
  writeFileSync(target, text);
  const deps = join(probe, 'node_modules');
  mkdirSync(deps);
  const link = join(deps, 'lib');
  symlinkSync(source, link, 'junction');
  reject('verify', root);
  reject('cleanup', root);
  unlinkSync(link);
  const packageDir = join(deps, '.pnpm');
  mkdirSync(packageDir);
  symlinkSync(packageDir, link, 'junction');
  expect(checkProbe(probe).status).toBe(0);
  expect(success('verify', root).outputsSha256).toMatch(/^[a-f0-9]{64}$/);
  unlinkSync(link);
  rmdirSync(packageDir);
  rmdirSync(deps);
  success('cleanup', root);
});

it('人工核实独立生成的忽略产物，新增或改动后旧摘要失效', () => {
  const { root, probe } = success('prepare');
  const dist = join(probe, 'dist');
  mkdirSync(dist);
  const artifact = join(dist, 'bundle.js');
  const external = join(temp, 'external.txt');
  writeFileSync(external, 'fixture-private-value');
  linkSync(external, artifact);
  reject('verify', root);
  unlinkSync(artifact);
  unlinkSync(external);
  writeFileSync(artifact, 'first');
  const { outputsSha256 } = success('verify', root);
  expect(outputsSha256).toMatch(/^[a-f0-9]{64}$/);
  reject('cleanup', root);
  writeFileSync(artifact, 'other');
  reject('cleanup', root, String(outputsSha256));
  expect(readFileSync(artifact, 'utf8')).toBe('other');
  success('cleanup', root, String(success('verify', root).outputsSha256));
  expect(existsSync(root)).toBe(false);
});

it('清单、原件登记和 Git 内部目录不接收额外写入，不能用 finish 绕过核验', () => {
  const { root, probe } = success('prepare');
  const record = join(root, 'review.json');
  const lock = join(source, '.git', 'howl-review.lock');
  const gitDir = git(probe, 'rev-parse', '--absolute-git-dir').trim();
  for (const path of [record, lock]) {
    const original = readFileSync(path);
    writeFileSync(path, 'fixture-private-value');
    reject('verify', root);
    reject('cleanup', root);
    expect(existsSync(probe)).toBe(true);
    writeFileSync(path, original);
  }
  const unknown = join(gitDir, 'scratch');
  writeFileSync(unknown, 'fixture-private-value');
  reject('cleanup', root);
  expect(readFileSync(unknown, 'utf8')).toBe('fixture-private-value');
  unlinkSync(unknown);
  reject('finish', root);
  expect(existsSync(probe)).toBe(true);
  git(source, 'worktree', 'remove', probe);
  // 模拟 Windows 上已撤登记但目录未收回的情况。
  mkdirSync(probe);
  reject('finish', root);
  rmdirSync(probe);
  success('finish', root);
  expect(existsSync(root)).toBe(false);
  expect(existsSync(lock)).toBe(false);
});
