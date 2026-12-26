// Runs only in a disposable review worktree. A plan contains literal edits, never shell commands.
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  lstatSync,
  realpathSync,
  mkdtempSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const nonempty = (x) => typeof x === 'string' && x.trim().length > 0;
const escapePattern = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const slash = (s) => s.replaceAll('\\', '/');

function validatePaths({ source, test, project }) {
  assert(typeof source === 'string' && typeof test === 'string', '无效路径');
  assert(['meta', 'client', 'unit'].includes(project), '仅支持 meta、client 和 unit');
  assert(/^(?:scripts|src)\/(?:[\w-]+\/)*[\w.-]+\.(?:mjs|ts|tsx)$/.test(source), '源码路径无效');
  assert(/^tests\/(?:[\w-]+\/)*[\w.-]+\.test\.tsx?$/.test(test), '测试路径无效');
  const expected = test.startsWith('tests/meta/')
    ? 'meta'
    : test.startsWith('tests/client/')
      ? 'client'
      : 'unit';
  assert(!test.startsWith('tests/e2e/') && project === expected, '测试分组不符');
}
export function prepareCase(plan, change, text) {
  validatePaths(plan);
  const { find, replace, title, line, error, hits = 1 } = change;
  assert(Number.isSafeInteger(hits) && hits > 0, '必须明确预期失败数');
  assert(
    nonempty(find) && typeof replace === 'string' && replace !== find,
    '需要非空原文和不同替换',
  );
  assert(
    nonempty(title) && nonempty(error) && Number.isSafeInteger(line) && line > 0,
    '缺少用例标题、断言行或预期错误',
  );
  assert(text.includes(find) && text.indexOf(find) === text.lastIndexOf(find), '原文须唯一命中');
  return text.replace(find, () => replace);
}

// A nonzero process exit alone cannot identify which test, or which assertion, failed.
export function validateRun(plan, data, code, change) {
  const expected = change ? 1 : 0;
  assert.equal(code, expected, '运行退出码异常或变异未被捕获');
  assert.equal(data.success, !change, '报告与实际退出不符');
  assert.equal(data.testResults.length, 1, '本次应仅执行指定文件');
  const suite = data.testResults[0];
  assert.equal(resolve(suite.name), resolve(plan.test), '执行文件不符');
  const rows = suite.assertionResults;
  const failed = rows.filter((t) => t.status === 'failed');
  const passed = rows.filter((t) => t.status === 'passed');
  assert.equal(data.numPassedTests, passed.length);
  assert.equal(data.numFailedTests, failed.length);
  assert.equal(failed.length, change ? (change.hits ?? 1) : 0, '命中数量偏离预期');
  assert(!suite.message, '存在套件异常');
  const titles = new Set((change ? [change] : plan.cases).map((item) => item.title));
  const selected = rows.filter((t) => titles.has(t.title));
  for (const title of titles)
    assert(
      selected.some((t) => t.title === title),
      '用例未执行 ' + title,
    );
  assert(
    selected.every((t) => ['failed', 'passed'].includes(t.status)),
    '目标用例跳过',
  );
  assert.equal(passed.length + failed.length, selected.length, '命中无关用例');
  for (const row of failed) {
    assert.equal(row.title, change.title, '非目标测试失败');
    assert.equal(row.failureMessages.length, 1, '额外失败');
    const message = slash(row.failureMessages[0]);
    const location = new RegExp(
      '(?:^|[ /(:])' + escapePattern(plan.test) + ':' + change.line + ':\\d+\\b',
      'm',
    );
    assert(
      /^AssertionError\b/.test(message) &&
        new RegExp(escapePattern(change.error) + '(?![\\p{L}\\p{N}_])', 'u').test(
          message.split('\n')[0],
        ) &&
        location.test(message),
      '未命中指定断言 ' + row.title + ' ' + plan.test + ':' + change.line,
    );
  }
  return {
    passed: passed.length,
    failed: failed.length,
    tests: selected.map((x) => x.fullName).sort(),
  };
}

function file(path) {
  const stat = lstatSync(path);
  assert(
    stat.isFile() && stat.nlink === 1 && realpathSync(path) === resolve(path),
    '需普通无链接文件',
  );
  execFileSync('git', ['ls-files', '--error-unmatch', '--', path], { stdio: 'pipe' });
  return readFileSync(path);
}

// Vitest's JSON only reports file-level errors. Inspect every suite in the SAME run,
// including describe/afterAll failures that accompany an expected assertion failure.
export async function runWithReporter(startVitest, test, options, output) {
  let valid = false;
  const audit = {
    onTestRunEnd(modules, unhandled, reason) {
      valid =
        modules.length === 1 &&
        ['passed', 'failed'].includes(reason) &&
        unhandled.length === 0 &&
        modules.every(
          (mod) =>
            [mod, ...mod.children.allSuites()].every((suite) => suite.errors().length === 0) &&
            [...mod.children.allTests()].every((item) => item.attempts().length <= 1),
        );
    },
  };
  const ctx = await startVitest([test], {
    ...options,
    run: true,
    watch: false,
    reporters: ['json', audit],
    outputFile: output,
  });
  await ctx.close();
  if (!valid) {
    console.error('套件或未捕获异常、重试或中断，拒绝采信探针');
    process.exitCode = 2;
  }
}

const runInChild = `
  import {startVitest} from 'vitest/node';
  import {runWithReporter} from ${JSON.stringify(import.meta.url)};
  const [test,project,testNamePattern,output]=process.argv.slice(1);
  await runWithReporter(startVitest,test,{project:[project],testNamePattern},output);
`;

function run(plan, change) {
  const keys = [...new Set((change ? [change] : plan.cases).map((c) => escapePattern(c.title)))];
  const folder = mkdtempSync(join(tmpdir(), 'howl-probe-'));
  const output = join(folder, 'result.json');
  try {
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        runInChild,
        '--',
        plan.test,
        plan.project,
        '(?:^|\\s)(?:' + keys.join('|') + ')$',
        output,
      ],
      { encoding: 'utf8', timeout: 120000, env: { ...process.env, NO_COLOR: '1' } },
    );
    if (r.error) throw r.error;
    if (r.status === 2) throw new Error('套件或未捕获异常、重试或中断，探针无效');
    assert(
      lstatSync(output, { throwIfNoEntry: false })?.isFile(),
      '缺 Vitest 报告，检查环境和用例',
    );
    return validateRun(plan, JSON.parse(readFileSync(output, 'utf8')), r.status, change);
  } finally {
    if (lstatSync(output, { throwIfNoEntry: false })?.isFile()) unlinkSync(output);
    rmdirSync(folder);
  }
}

async function probe(args) {
  assert.equal(args.length, 1, '用法 node scripts/review-probe.mjs <计划.json>');
  const { assertProbeSandbox } = await import('./review-sandbox.mjs');
  const { head } = assertProbeSandbox();
  const plan = JSON.parse(readFileSync(args[0], 'utf8'));
  assert(Array.isArray(plan.cases) && plan.cases.length > 0, '缺少变异');
  assert(plan.head === head, '计划版本不符');
  const { source, test } = plan;
  validatePaths(plan);
  const bytes = file(source);
  const testBytes = file(test);
  const text = bytes.toString('utf8');
  assert(bytes.equals(Buffer.from(text)), '源码必须是 UTF-8');
  const edits = plan.cases.map((c) => Buffer.from(prepareCase(plan, c, text)));
  const before = run(plan, null);
  console.log(head, test, '改前通过', before.passed);
  for (const [index, edit] of edits.entries()) {
    const change = plan.cases[index];
    assert(file(source).equals(bytes) && file(test).equals(testBytes), '执行前输入变化');
    let red;
    try {
      writeFileSync(source, edit);
      assert(file(source).equals(edit), '注入失败');
      red = run(plan, change);
      assert.deepEqual(
        red.tests,
        before.tests.filter((name) => name === change.title || name.endsWith(' ' + change.title)),
        '变异前后用例清单不符',
      );
    } finally {
      assert(file(source).equals(edit), '检测到其他改动，保留现场');
      writeFileSync(source, bytes);
      assert(file(source).equals(bytes) && file(test).equals(testBytes), '恢复失败');
    }
    console.log(
      index + 1,
      change.title,
      '行',
      change.line,
      change.error,
      '命中',
      red.failed,
      '已还原',
    );
  }
  const after = run(plan, null);
  assert.deepEqual(after, before, '恢复后断言清单变化');
  assertProbeSandbox();
  console.log(head, test, '恢复后通过', after.passed);
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  probe(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
