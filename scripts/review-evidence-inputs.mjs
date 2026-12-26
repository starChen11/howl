import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { availableParallelism, release } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const digest = (data) => createHash('sha256').update(data).digest('hex');
export function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

export function outside(root, path) {
  const part = relative(root, path);
  return isAbsolute(part) || part === '..' || part.startsWith('..' + sep);
}

// 只允许固定命令。子进程不继承 API 密钥、运行器注入或改写用例选择的变量。
const SETTINGS = [
  'NODE_ENV',
  'CI',
  'TZ',
  'LANG',
  'LC_ALL',
  'PERF_PORT',
  'E2E_PORT',
  'HOWL_PYTHON',
  'PATH',
];
const SYSTEM = [
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'HOME',
  'TMP',
  'TEMP',
  'TMPDIR',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'HOMEDRIVE',
  'HOMEPATH',
  'PROGRAMDATA',
  'PNPM_HOME',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'USERNAME',
  'USER',
];
const env = Object.fromEntries(
  [...SETTINGS, ...SYSTEM]
    .filter((k) => process.env[k] !== undefined)
    .map((k) => [k, process.env[k]]),
);
export function pnpm(args, stdio = 'pipe') {
  return spawnSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, {
    shell: process.platform === 'win32',
    env: { ...env, PLAYWRIGHT_LIST_OMIT_TAGS: '1', HOWL_DIAGNOSTICS: '0' },
    stdio,
    encoding: 'utf8',
    windowsHide: true,
  });
}

export function chromeBinary() {
  const paths =
    process.platform === 'win32'
      ? [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']]
          .filter(Boolean)
          .map((base) => join(base, 'Google/Chrome/Application/chrome.exe'))
      : [
          process.platform === 'darwin'
            ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
            : '/opt/google/chrome/chrome',
        ];
  const path = paths.find((p) => existsSync(p));
  requireEvidence(path, '没有找到 Chrome 可执行文件');
  return path;
}

export function readFile(path) {
  requireEvidence(
    lstatSync(path).isFile() && !relative(resolve(path), realpathSync.native(path)),
    '拒绝链接或非文件',
  );
  return readFileSync(path);
}

// 输出目录和依赖都按实际字节核对。pnpm 的联接及 .bin 启动脚本含安装目录，
// 同版副本之间仅将这些绝对路径规范化为相对路径。
export function tree(dir) {
  const root = realpathSync.native('.');
  const hash = createHash('sha256');
  const modules = dir === 'node_modules';
  const files = [];
  const portable = root.replaceAll('\\', '/');
  const wsl = portable.replace(/^([A-Za-z]):\//, (_, drive) => '/mnt/' + drive.toLowerCase() + '/');
  requireEvidence(lstatSync(dir).isDirectory(), '必须使用独立的真实目录 ' + dir);
  function visit(path) {
    for (const item of readdirSync(path, { withFileTypes: true })) {
      if (
        path === 'node_modules' &&
        [
          '.vite',
          '.vite-temp',
          '.vitest-cache',
          '.modules.yaml',
          '.pnpm-workspace-state-v1.json',
        ].includes(item.name)
      )
        continue;
      const file = join(path, item.name);
      if (item.isDirectory()) {
        visit(file);
        continue;
      }
      if (modules && item.isSymbolicLink()) {
        const target = realpathSync.native(file);
        requireEvidence(!outside(join(root, dir), target), '依赖链接指向副本外');
        hash.update(JSON.stringify([file, 'link', relative(root, target)]));
        continue;
      }
      requireEvidence(item.isFile(), '产物或依赖文件异常');
      files.push(file);
    }
  }
  visit(dir);
  // 与 scripts/verify.ts 收据相同，按完整相对路径排序。
  for (const file of files.sort()) {
    let bytes = readFileSync(file);
    if (modules && file.includes(sep + '.bin' + sep)) {
      bytes = Buffer.from(
        bytes
          .toString()
          .replaceAll(root, '<root>')
          .replaceAll(portable, '<root>')
          .replaceAll(wsl, '<root>'),
      );
    }
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  return hash.digest('hex');
}

const git = (...args) =>
  execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8' });
function tracked() {
  requireEvidence(!git('rev-parse', '--show-prefix').trim(), '从仓库根目录运行');
  requireEvidence(!git('status', '--porcelain', '--untracked-files=all'), '工作树不干净');
  const extra = git('ls-files', '--others', '--directory', '-z').split('\0').filter(Boolean);
  for (const path of extra) {
    requireEvidence(
      /^(node_modules|coverage|dist|test-results|playwright-report|blob-report)\/$/.test(path) &&
        lstatSync(path.slice(0, -1)).isDirectory(),
      '存在未知输入、环境文件或链接',
    );
  }
  const index = git('ls-files', '--stage', '-z');
  const files = [0, 0, 0];
  const bytes = createHash('sha256');
  for (const entry of index.split('\0').filter(Boolean)) {
    const match = entry.match(/^100(?:644|755) ([a-f0-9]+) 0\t(.+)$/);
    requireEvidence(match, '受控文件类型或索引异常');
    const [, oid, path] = match;
    requireEvidence(!/(^|\/)\.env($|\.)/.test(path) || path === '.env.example', '拒绝环境文件');
    const data = readFile(path);
    // git status 可被 assume-unchanged 或换行规范化掩盖，逐项与索引中的 blob 比对。
    const blob = createHash(oid.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + data.length + '\0')
      .update(data);
    requireEvidence(blob.digest('hex') === oid, '实际受控文件字节与索引不符');
    bytes.update(JSON.stringify([path, data.length])).update(data);
    if (/^tests\/(?!e2e\/).*\.test\.tsx?$/.test(path))
      files[path.startsWith('tests/client/') ? 0 : path.startsWith('tests/meta/') ? 2 : 1]++;
  }
  return {
    head: git('rev-parse', 'HEAD').trim(),
    index: digest(index),
    bytes: bytes.digest('hex'),
    files,
  };
}

export function inputs(chrome) {
  const version = tracked();
  const lock = digest(readFile('pnpm-lock.yaml'));
  requireEvidence(
    lock === digest(readFile('node_modules/.pnpm/lock.yaml')),
    '已安装依赖与锁文件不符',
  );
  const result = pnpm(['--version']);
  const manager = 'pnpm@' + result.stdout?.trim();
  requireEvidence(
    result.status === 0 && manager === JSON.parse(readFile('package.json')).packageManager,
    'pnpm 版本不符',
  );
  const settings = SETTINGS.map((k) => [k, env[k]]);
  return {
    ...version,
    lock,
    modules: tree('node_modules'),
    manager,
    node: process.version,
    os: [process.platform, process.arch, release(), availableParallelism()],
    chrome: digest(readFileSync(chrome ?? chromeBinary())),
    settings: digest(JSON.stringify(settings)),
  };
}
