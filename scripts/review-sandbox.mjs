#!/usr/bin/env node
import {
  closeSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  check,
  digest,
  directory,
  git,
  inspectOutputs,
  regular,
  snapshot,
} from './review-sandbox-files.mjs';

const temp = () => realpathSync.native(tmpdir());
const manifest = (root) => join(root, 'review.json');
const marker = (owner) => join(owner.admin, 'howl-review.lock');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const exists = (path) => Boolean(lstatSync(path, { throwIfNoEntry: false }));

function registry(source) {
  return git(source, 'worktree', 'list', '--porcelain', '-z')
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const [line, ...fields] = entry.split('\0');
      check(line.startsWith('worktree '), '工作树登记异常');
      return { path: resolve(line.slice(9)), fields };
    });
}

function registration(entries, path, head, copy) {
  const matches = entries.filter((item) => item.path === path);
  check(matches.length === 1, '缺少唯一工作树登记');
  const { fields } = matches[0];
  check(fields[0] === 'HEAD ' + head, '工作树版本已变化');
  if (copy) check(same(fields, ['HEAD ' + head, 'detached']), '副本须为未锁定的分离工作树');
  return fields;
}

function validateRoot(root) {
  check(
    typeof root === 'string' &&
      dirname(root) === temp() &&
      /^howl-review-[a-zA-Z0-9]{6}$/.test(basename(root)),
    '需要 prepare 返回的临时根目录',
  );
  return directory(root);
}

function locations(root, count) {
  const paths = { probe: join(root, 'probe') };
  if (count === 2) paths.full = join(root, 'full');
  return paths;
}

function compareSource(session) {
  const { source, owner, content, fields } = session;
  const current = snapshot(source);
  check(same(current.owner, owner) && same(current.content, content), '原件、索引或版本已变化');
  const entries = registry(source);
  check(same(registration(entries, source, content.head), fields), '原件登记已变化');
  return entries;
}

function verify(session, hashFiles) {
  const { root, id, source, content, copies } = session;
  check(validateRoot(root) === id, '根目录被替换');
  const paths = locations(root, copies.length);
  const expected = ['review.json', ...Object.keys(paths)].sort();
  check(same(readdirSync(root).sort(), expected), '临时目录内有多余内容或缺少副本');
  const entries = compareSource(session);
  const generated = [];
  for (const [index, path] of Object.values(paths).entries()) {
    registration(entries, path, content.head, true);
    const copy = snapshot(path, true, copies[index].admin);
    check(same(copy.owner, copies[index]) && same(copy.content, content), '副本、索引或版本已变化');
    generated.push(...copy.generated);
  }
  const { head, filesSha256, indexSha256 } = content;
  return {
    root,
    source,
    head,
    filesSha256,
    indexSha256,
    ...paths,
    ...inspectOutputs(generated, hashFiles),
  };
}

function prepare(source, count) {
  const { owner, content } = snapshot(source);
  const entries = registry(source);
  const fields = registration(entries, source, content.head);
  check(!exists(manifest(dirname(source))), '不能从副本再准备副本');
  const base = temp();
  check(
    !entries.some(({ path }) => base === path || base.startsWith(path + sep)),
    '临时目录必须在工作树外',
  );
  const lock = marker(owner);
  check(!exists(lock), '原件已有本轮登记，先核对并收回前一轮副本');
  const fd = openSync(lock, 'wx', 0o600);
  let root;
  try {
    root = mkdtempSync(join(temp(), 'howl-review-'));
    const id = validateRoot(root);
    const copies = [];
    for (const path of Object.values(locations(root, count))) {
      check(!exists(path), '副本路径已被占用');
      git(source, 'worktree', 'add', '--detach', path, content.head);
      const copy = snapshot(path, true);
      check(same(copy.content, content) && !copy.generated.length, '新副本存在额外内容或字节不符');
      copies.push(copy.owner);
    }
    const session = { root, id, source, owner, content, fields, copies };
    const record = JSON.stringify(session);
    writeFileSync(manifest(root), record, { flag: 'wx', mode: 0o600 });
    writeFileSync(fd, digest(record));
    return verify(session, true);
  } catch (error) {
    throw new Error(error.message + '。准备未完成，请手动核实 ' + (root ?? '') + ' 和 ' + lock);
  } finally {
    closeSync(fd);
  }
}

function parseRecord(bytes) {
  try {
    return JSON.parse(bytes);
  } catch {
    throw new Error('清单格式异常');
  }
}

// 锚点放在原件专属的 Git 管理目录。路径和副本角色由脚本推导，拒用清单提供的删除路径。
function loadSession(root, source) {
  const id = validateRoot(root);
  const bytes = regular(manifest(root));
  const session = parseRecord(bytes);
  check(
    session.root === root && session.source === source && id === session.id,
    '不是本轮原件或副本',
  );
  directory(source);
  const admin = resolve(git(source, 'rev-parse', '--absolute-git-dir').trimEnd());
  directory(admin);
  const lock = marker({ admin });
  check(regular(lock).toString() === digest(bytes), '登记或清单已变化');
  check(session.owner.admin === admin && [1, 2].includes(session.copies.length), '登记无效');
  return session;
}

export function assertProbeSandbox(cwd = process.cwd()) {
  const root = dirname(cwd);
  validateRoot(root);
  check(cwd === join(root, 'probe'), '只允许在本轮探针副本运行');
  directory(cwd);
  regular(join(cwd, '.git'));
  const { source } = parseRecord(regular(manifest(root)));
  check(
    registry(cwd).some((entry) => entry.path === source),
    '找不到原件登记',
  );
  return verify(loadSession(root, source), false);
}

function cleanup(session, report, confirmed) {
  const { source, root, copies } = session;
  check(
    confirmed === report.outputsSha256,
    '请先核对 verify 列出的产物来源，再提供本轮 outputsSha256',
  );
  const paths = Object.values(locations(root, copies.length));
  for (const [index, path] of paths.entries()) {
    check(
      same(loadSession(root, source), session) && directory(path) === copies[index].id,
      '回收前归属已变化',
    );
    git(source, 'worktree', 'remove', path);
    check(!registry(source).some((entry) => entry.path === path), '工作树登记残留，请保留现场');
  }
  return { ...report, ...finish(session) };
}

function finish(session) {
  const { source, root, owner, copies } = session;
  const paths = Object.values(locations(root, copies.length));
  const entries = compareSource(session);
  check(!entries.some(({ path }) => paths.includes(path)), '副本仍有登记，请保留现场');
  check(!paths.some(exists), '目录残留，请按撤下步骤核实 Windows 联接，处理后再运行 finish');
  check(
    same(readdirSync(root), ['review.json']) && same(loadSession(root, source), session),
    '收尾时清单或目录变化',
  );
  unlinkSync(manifest(root));
  rmdirSync(root);
  unlinkSync(marker(owner));
  return { root, source, removed: true };
}

function main(args) {
  const [action, value, confirmed] = args;
  const source = process.cwd();
  if (action === 'prepare' && args.length <= 2 && [undefined, '1', '2'].includes(value)) {
    return prepare(source, Number(value ?? 1));
  }
  if (action === 'finish' && args.length === 2) return finish(loadSession(value, source));
  if (
    (action === 'verify' && args.length === 2) ||
    (action === 'cleanup' && [2, 3].includes(args.length))
  ) {
    const session = loadSession(value, source);
    const report = verify(session, true);
    return action === 'verify' ? report : cleanup(session, report, confirmed);
  }
  throw new Error(
    '用法 node scripts/review-sandbox.mjs prepare [1|2] | verify <root> | cleanup <root> [outputsSha256] | finish <root>',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
