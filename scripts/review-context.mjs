#!/usr/bin/env node
// Read-only navigation for a trusted repository. Only changed paths, never source lines.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productImpact } from './review-impact.mjs';

const USAGE =
  '用法 node scripts/review-context.mjs --base <sha> [--batch | --replay <sha> | [--previous <sha>] [--rfc 013]]';
const DOCS = new Set([
  'AGENTS.md',
  'docs/process/WORKFLOW.md',
  'docs/process/ASK-USER.md',
  'docs/process/SUBAGENT-REVIEW.md',
  'docs/process/REVIEW-PROMPT.md',
  'docs/process/TOOLING-TESTS.md',
]);
const TOOL = 'scripts/task-context.mjs';
const TEST = 'tests/meta/task-context.test.ts';
const HINTS = {
  待核: '对照测试准备、入口、原断言和样本，确认属于本例且未削弱。证据明确才按实际影响分级，否则 D。',
  A: '人工确认仅为白名单纯叙述或排版，权限、执行与验收语义均未改动。检查差异、链接、演练、技能锁与追踪。',
  B: '人工确认定位工具与专用回归独立，未参与构建、测试选取、规则裁决或共用执行，原有断言未削弱。执行 A 项、工具正反例、相邻输入、相关工程测试、格式与静态检查，逐项说明不适用范围。',
  C: '候选，人工核查全部差异、关联消费端、断言与记录。仅契约内且已 Reviewed 的局部维护可按流程 §3 定向复核，实跑专项与受影响的 Chrome。正式阶段仍跑 pnpm test 等交付检查，构建、类型及未受影响项缺可信本版证据须亲跑。',
  D: '独立全量与变异，维护任务跑 TOOLING-TESTS「复跑」全部步骤。禁止用他人结果抵扣。',
};

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function options(args) {
  const planning = args.includes('--batch');
  if (planning) {
    check(args.length === 3 && args[1] !== '--batch', USAGE);
    args = args.filter((s) => s !== '--batch');
  }
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i],
      value = args[i + 1];
    check(['--base', '--previous', '--rfc', '--replay'].includes(key) && !flags.has(key), USAGE);
    check((key === '--rfc' ? /^\d{3}$/ : /^[0-9a-f]{7,64}$/i).test(value), USAGE);
    flags.set(key, value);
  }
  check(flags.has('--base'), USAGE);
  const replay = flags.get('--replay');
  if (replay) check(flags.size === 2 && !planning, USAGE);
  return {
    planning,
    replay,
    base: flags.get('--base'),
    previous: flags.get('--previous'),
    id: flags.get('--rfc'),
  };
}

function git(args, message = '无法读取 Git 信息，请核对仓库与版本') {
  const result = spawnSync('git', ['--no-optional-locks', '--no-replace-objects', ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  check(result.status === 0, message);
  return result.stdout;
}

// Resolve object prefixes directly, never user-supplied revision expressions or branch names.
function resolveCommit(prefix) {
  const message = '提交不存在、有歧义或并非提交对象';
  const sha = git(['rev-parse', '--disambiguate=' + prefix.toLowerCase()], message).trim();
  check(
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) &&
      sha.startsWith(prefix.toLowerCase()) &&
      git(['cat-file', '-t', sha], message).trim() === 'commit',
    message,
  );
  return sha;
}

function versions({ base, previous, replay }) {
  check(
    relative(process.cwd(), git(['rev-parse', '--show-toplevel']).trim()) === '',
    '请在仓库根目录运行',
  );
  const head = replay
    ? resolveCommit(replay)
    : git(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  const chain = [resolveCommit(base)];
  if (previous) chain.push(resolveCommit(previous));
  for (const [i, start] of chain.entries()) {
    git(
      ['merge-base', '--is-ancestor', start, chain[i + 1] ?? head],
      '无法确认祖先关系，核对基线、上轮与 HEAD 的顺序及历史完整性',
    );
  }
  return { head, chain };
}

function display(path) {
  return JSON.stringify(path);
}

// Porcelain -z puts the destination first. Raw diff -z uses the reverse order.
function workspace(paths) {
  const entries = git([
    'status',
    '--porcelain=v1',
    '--find-renames',
    '--ignore-submodules=none',
    '--untracked-files=all',
    '-z',
  ]).split('\0');
  const lines = [];
  for (let i = 0; i < entries.length - 1; i++) {
    const status = entries[i].slice(0, 2);
    const to = entries[i].slice(3);
    const from = /[RC]/.test(status) ? entries[++i] : undefined;
    paths?.add(to);
    if (from) paths?.add(from);
    lines.push(status + ' ' + (from ? display(from) + ' → ' : '') + display(to));
  }
  return lines;
}

function changes(from, head) {
  const entries = git([
    'diff',
    '--raw',
    '-z',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=none',
    '--find-renames',
    from,
    head,
    '--',
  ]).split('\0');
  const files = [];
  for (let i = 0; i < entries.length - 1; i++) {
    const [oldMode, newMode, , , status] = entries[i].slice(1).split(' ');
    const path = entries[++i];
    const other = /^[RC]/.test(status) ? entries[++i] : undefined;
    const regular = newMode === '100644' && (oldMode === '100644' || oldMode === '000000');
    const line = status + ' ' + display(path) + (other ? ' → ' + display(other) : '');
    files.push({ path, line, regular, status });
  }
  return files;
}

function category({ path, regular, status }) {
  if (!regular || !['A', 'M'].includes(status)) return 'D';
  if (DOCS.has(path)) return 'A';
  if ([TOOL, TEST].includes(path)) return 'B';
  return 'D';
}

// Obvious risk signals can only raise the recommendation. A path or count cannot prove safety.
function level(files, from, head, blocked, product) {
  if (blocked || !files.length) return 'D';
  const grade = category(files[0]);
  if (grade === 'D' || files.some((file) => category(file) !== grade))
    return productImpact(files, (paths) =>
      git([
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--unified=0',
        from,
        head,
        '--',
        ...paths,
      ]),
    );
  if (product) return 'D';
  const testsOnly = grade === 'B' && files.some((file) => file.path === TEST);
  const diff = git([
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--unified=0',
    from,
    head,
    '--',
    ...(testsOnly ? [TEST] : []),
  ]);
  if (/^(?:Binary files |GIT binary patch)/m.test(diff)) return 'D';
  const lines = diff
    .split('\n')
    .filter((line) => /^[+-]/.test(line) && !/^(?:--- |\+\+\+ )/.test(line));
  if (!lines.length) return 'D';
  if (
    grade === 'A' &&
    lines.some((s) =>
      /权限|授权|验收|门禁|运行|测试|命令|执行|阈值|检查|规则|批准|禁止|提交|合并|允许|跳过|必须|应当|无需|不得|评审|pnpm|git |node |skip|must|require/i.test(
        s,
      ),
    )
  )
    return 'D';
  if (testsOnly) {
    const balance = new Map();
    for (const line of lines) {
      if (/^\+.*\.(?:skip|only|todo|fails)\b/.test(line)) return 'D';
      // Keep each previous assertion's matcher and expected value, even after local refactoring.
      const matcher = line.match(/\.(?:not\.)?to[A-Z]\w*\s*\(.*$/)?.[0];
      if (!matcher && /^-.*\b(?:expect|assert|it|test)\s*\(/.test(line)) return 'D';
      if (matcher)
        balance.set(matcher, (balance.get(matcher) ?? 0) + (line.startsWith('+') ? 1 : -1));
    }
    if ([...balance.values()].some((count) => count < 0)) return 'D';
  }
  return grade;
}

function scope(label, from, head, blocked, product) {
  const files = changes(from, head);
  const grade = level(files, from, head, blocked, product);
  return [
    label + ' ' + from + '..' + head + '，' + files.length + ' 个文件，建议 ' + grade,
    ...files.map((file) => file.line),
    grade === 'D'
      ? (blocked
          ? '工作区或上轮材料异常。'
          : '先查实际风险。未识别或混合需人工定界，影响不明从严。') + HINTS.D
      : HINTS[grade],
  ];
}

function reviewer(id, head, previous) {
  if (!id) return { lines: [], blocked: false };
  const locator = fileURLToPath(new URL('./task-context.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [locator, '--rfc', id, '--role', 'reviewer'], {
    encoding: 'utf8',
  });
  check(result.status === 0, result.status === 1 ? result.stderr.trim() : '无法定位 RFC 评审材料');
  const text = result.stdout.trim();
  check(text.split('\n')[1]?.startsWith(head + ' '), 'RFC 版本已变化，请重新定位');
  const range = text.match(/^reviews\/REVIEW-RFC-\d{3}\.md:(\d+)-(\d+) /m);
  if (!range) return { lines: [text], blocked: Boolean(previous) };
  const path = 'reviews/REVIEW-RFC-' + id + '.md';
  const rows = readFileSync(path, 'utf8').split(/\r?\n/);
  const anchors = new Map();
  for (let n = Number(range[1]); n <= Number(range[2]); n++) {
    for (const key of rows[n - 1].match(/\bC-\d+\b/g) ?? [])
      if (!anchors.has(key)) anchors.set(key, key + '@' + n);
  }
  return {
    lines: [
      text,
      '上轮编号线索（含引用） ' + ([...anchors.values()].join('、') || '按以上行号查原文'),
    ],
    blocked: text.includes('轮次顺序异常'),
  };
}

// Count each path once per non-merge commit, including reverts and both ends of a rename.
// Staged, unstaged and untracked changes form one more snapshot, never a review verdict.
function batch(base, head) {
  const history = git([
    'log',
    '--full-history',
    '--no-merges',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--format=',
    '--name-only',
    '-z',
    base + '..' + head,
    '--',
    'src/',
    'tests/',
  ]);
  const counts = new Map();
  const tests = new Set();
  function add(path) {
    if (path.startsWith('src/')) counts.set(path, (counts.get(path) ?? 0) + 1);
    if (path.startsWith('tests/')) tests.add(path);
  }
  for (const path of history.split('\0')) add(path);
  const local = new Set();
  workspace(local);
  for (const path of local) add(path);
  const repeated = [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  return [
    '准备交付 ' +
      base +
      '..' +
      head +
      '，按非合并提交计次，工作区另算一次。含撤回、删除与改名两端。',
    '重复源码路径 ' + repeated.length + '，测试路径 ' + tests.size + '（各列最多 8 条）',
    ...repeated.slice(0, 8).map(([path, n]) => n + ' 次 ' + display(path)),
    ...[...tests].sort().slice(0, 8).map(display),
    '先按批准范围核对同一操作的来源、相邻入口、失败例与正常对照。仅供排查，不决定分级、选测或通过。',
  ].join('\n');
}

function review(request) {
  const { head, chain } = versions(request);
  if (request.replay) {
    const files = changes(chain[0], head);
    const grade = level(files, chain[0], head, false, false);
    return (
      '历史演练 ' +
      chain[0] +
      '..' +
      head +
      '，' +
      files.length +
      ' 个文件，建议 ' +
      grade +
      '。仅比较提交，不作验收。'
    );
  }
  if (request.planning) return batch(chain[0], head);
  const dirty = workspace();
  const rfc = reviewer(request.id, head, request.previous);
  const lines = [
    'HEAD ' + head,
    dirty.length
      ? '工作区有差异，以下为暂存与未暂存状态，?? 表示未跟踪。未提交差异须另行核对。'
      : '工作区干净',
    ...dirty,
    ...rfc.lines,
    ...chain.flatMap((from, i) =>
      scope(
        i ? '本轮增量' : '整批',
        from,
        head,
        dirty.length > 0 || rfc.blocked,
        Boolean(request.id),
      ),
    ),
    '仅供定位与建议，不判定批准、关闭或免测。核对全部范围与实际语义，高风险、共用验证或影响不明按 D。',
    '先做低成本检查，逐条复验历次全部未关闭项、正常对照与相邻路径，核对所有新增差异和验收。发现阻塞时汇总可快速确认的问题，未跑项记未验证。',
    request.previous
      ? '人工核对上轮完整评审、原始证据、所有问题及增量独立性。不得自动降级，证据不足或存在耦合按整批重评。'
      : '无上轮版本，核对整批差异，按任务范围验证。',
  ];
  return lines.join('\n');
}

try {
  console.log(review(options(process.argv.slice(2))));
} catch (error) {
  console.error(error.code ? '定位失败，请核对材料和访问权限。' : error.message);
  process.exitCode = 1;
}
