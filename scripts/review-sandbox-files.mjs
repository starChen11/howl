import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export function check(ok, message) {
  if (!ok) throw new Error(message);
}

export function git(cwd, ...args) {
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) {
    check(!process.env[key], '请先移除指向其他 Git 目录或索引的环境设置');
  }
  try {
    return execFileSync(
      'git',
      [
        '--no-optional-locks',
        '--no-replace-objects',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 },
    );
  } catch {
    throw new Error('Git ' + args[0] + ' 失败，请核对工作树和权限');
  }
}

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function directory(path) {
  const stat = lstatSync(path, { bigint: true });
  check(stat.isDirectory() && realpathSync.native(path) === path, '目录异常或经过链接');
  return [stat.dev, stat.ino, stat.birthtimeNs].join('/');
}

export function regular(path) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.nlink === 1, '拒绝非普通文件或硬链接');
  return readFileSync(path);
}

const outputNames = new Set([
  'node_modules',
  'dist',
  'coverage',
  'test-results',
  'playwright-report',
  'blob-report',
]);

// 不经过 Git 的换行或过滤器，逐个将实际字节与暂存区的 blob ID 比较。
function inventory(cwd, head) {
  const index = git(cwd, 'ls-files', '--stage', '-v', '-z');
  const files = new Set();
  const folders = new Set();
  const hash = createHash('sha256');
  for (const row of index.split('\0').filter(Boolean)) {
    const match = /^H (100644|100755) ([0-9a-f]+) 0\t([^\r\n\\]+)$/.exec(row);
    check(match, '索引有链接、子模块、隐藏改动或不支持的路径');
    const [, mode, oid, name] = match;
    const parts = name.split('/');
    check(!outputNames.has(parts[0]), '受控文件不能与产物目录重叠');
    let path = cwd;
    for (const [index, part] of parts.entries()) {
      check(!['', '.', '..', '.git'].includes(part) && !part.includes(':'), '路径异常');
      check(!/^\.env(?:\.|$)/i.test(part) || part === '.env.example', '拒绝复制环境文件');
      path = join(path, part);
      if (index === parts.length - 1) break;
      if (!folders.has(path)) directory(path);
      folders.add(path);
    }
    const bytes = regular(path);
    const blob = createHash(head.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex');
    check(blob === oid, '受控文件字节与索引不一致');
    files.add(path);
    hash.update(JSON.stringify([mode, name, digest(bytes)]));
  }
  return { files, folders, filesSha256: hash.digest('hex'), indexSha256: digest(index) };
}

function outputs(cwd, { files, folders }) {
  const found = [];
  function visit(folder) {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (folder === cwd && name === '.git') continue;
      if (folders.has(path)) visit(path);
      else if (!files.has(path)) {
        check(folder === cwd && outputNames.has(name), '副本中存在额外文件或目录');
        directory(path);
        git(cwd, 'check-ignore', '-q', '--', name + '/');
        found.push(path);
      }
    }
  }
  visit(cwd);
  return found;
}

// Git 撤下工作树时也会移除其管理目录。索引由 Git 自行刷新，已单独核对全部条目。
function adminDigest(admin) {
  const hash = createHash('sha256');
  function visit(folder) {
    for (const name of readdirSync(folder).sort()) {
      check(!/^\.env(?:\.|$)/i.test(name), 'Git 管理目录有未知输入');
      const path = join(folder, name);
      const stat = lstatSync(path);
      hash.update(JSON.stringify(path));
      if (stat.isDirectory()) visit(path);
      else {
        const bytes = regular(path);
        if (path !== join(admin, 'index')) hash.update(digest(bytes));
      }
    }
  }
  visit(admin);
  return hash.digest('hex');
}

export function snapshot(cwd, copy = false, expectedAdmin) {
  const id = directory(cwd);
  const dotGit = lstatSync(join(cwd, '.git'));
  check(dotGit.isDirectory() || (dotGit.isFile() && dotGit.nlink === 1), 'Git 入口异常');
  const [top, gitDir, common, head] = git(
    cwd,
    'rev-parse',
    '--show-toplevel',
    '--absolute-git-dir',
    '--path-format=absolute',
    '--git-common-dir',
    'HEAD',
  )
    .trimEnd()
    .split('\n');
  check(
    resolve(top) === cwd && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head),
    '请在原件或副本根目录执行',
  );
  const admin = resolve(gitDir);
  check(!expectedAdmin || admin === expectedAdmin, 'Git 管理目录已变化');
  const adminId = directory(admin);
  const owner = { id, admin, adminId };
  if (copy) {
    check(dirname(admin) === join(common, 'worktrees'), '副本未登记');
    const pointer = regular(join(cwd, '.git')).toString().trimEnd();
    check(pointer.startsWith('gitdir: ') && resolve(pointer.slice(8)) === admin, '副本指向错误');
    check(
      resolve(regular(join(admin, 'gitdir')).toString().trimEnd()) === join(cwd, '.git'),
      '登记指向错误',
    );
    owner.adminSha256 = adminDigest(admin);
  }
  check(
    !git(cwd, 'status', '--porcelain=v1', '--untracked-files=all', '-z'),
    '需要已提交、干净的工作树',
  );
  const listing = inventory(cwd, head);
  const { filesSha256, indexSha256 } = listing;
  return {
    owner,
    content: { head, common: resolve(common), filesSha256, indexSha256 },
    generated: copy ? outputs(cwd, listing) : [],
  };
}

// pnpm 可在依赖树内部使用联接。只记录链接，不递归进入其目标。
export function inspectOutputs(paths, hashFiles) {
  const hash = createHash('sha256');
  const outputs = [];
  for (const path of paths.sort()) {
    const summary = { path, files: 0, links: 0 };
    const modules = path.endsWith(sep + 'node_modules');
    hash.update(JSON.stringify([path, directory(path)]));
    function visit(folder) {
      const entries = readdirSync(folder, { withFileTypes: true });
      for (const entry of entries.sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )) {
        const file = join(folder, entry.name);
        check(entry.name !== '.git' && !/^\.env(?:\.|$)/i.test(entry.name), '产物中有未知输入');
        if (entry.isSymbolicLink()) {
          const link = readlinkSync(file);
          check(
            modules && resolve(dirname(file), link).startsWith(path + sep),
            '拒绝外部联接或未知链接',
          );
          const target = realpathSync.native(file);
          check(target.startsWith(path + sep), '拒绝外部联接或未知链接');
          hash.update(JSON.stringify(['link', file, link, target]));
          summary.links++;
        } else if (entry.isDirectory()) {
          hash.update(JSON.stringify(['directory', file]));
          visit(file);
        } else {
          check(entry.isFile(), '产物中存在特殊文件');
          // pnpm 的包内容可能与只读存储硬链接，其他产物必须独立。
          if (!modules) check(lstatSync(file).nlink === 1, '产物中存在硬链接');
          if (hashFiles) hash.update(JSON.stringify(['file', file, digest(readFileSync(file))]));
          summary.files++;
        }
      }
    }
    visit(path);
    outputs.push(summary);
  }
  return paths.length && hashFiles ? { outputs, outputsSha256: hash.digest('hex') } : { outputs };
}
