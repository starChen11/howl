import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewFixture } from './review-fixture';

// Each fixture uses a private local repository. Keep the existing tooling timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const tool = 'scripts/task-context.mjs';
const regression = 'tests/meta/task-context.test.ts';
const guide = 'docs/process/ASK-USER.md';
const layout = 'src/client/styles/layout.css';
const report = 'reviews/REVIEW-RFC-013.md';
const index = [
  '## 2. 状态',
  '| RFC | Status |',
  '|---|---|',
  '| [RFC-011](RFCs/RFC-011-player.md) | Reviewed |',
  '| [RFC-013](RFCs/RFC-013-test.md) | Implemented |',
  '## 3. 依赖',
  '| RFC | 直接前置 |',
  '|---|---|',
  '| RFC-013 | 011 |',
].join('\n');
let cwd: string;
let base: string;

const { git, put, commit, invoke } = reviewFixture(() => cwd);

function success(...extra: string[]) {
  const result = invoke('--base', base.slice(0, 7), ...extra);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'howl 评审定位 '));
  git('init', '-q');
  base = commit({
    [guide]: '示例一\n',
    [layout]: 'body {}\n',
    [tool]: 'tool\n',
    [regression]: 'expect(ok).toBe(true);\n',
  });
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('送审前按路径合计提交，工作区算一次，测试去重，既不选测也不判级', () => {
  const action = 'src/server/replay/normalize.ts';
  const first = commit({ [action]: '秘密甲', [regression]: '保密内容' });
  commit({ [action]: '秘密乙', [regression]: '保密更新' });
  put(action, '秘密丙');
  git('add', '--', action);
  put(action, '秘密丁');
  put('tests/某个 回归.test.ts', '私有断言');
  put('private-notes.md', '不传日志');
  const snapshot = () => readFileSync(join(cwd, '.git/index'));
  const before = snapshot();
  const out = success('--batch');
  expect(snapshot()).toEqual(before);
  expect(out).toContain('3 次 "src/server/replay/normalize.ts"');
  expect(out).toContain('测试路径 2');
  expect(out.split(regression)).toHaveLength(2);
  expect(out).toContain('某个 回归.test.ts');
  expect(out).toContain('对照');
  expect(out).toContain('不决定');
  expect(out).not.toMatch(/秘密|保密|私有|private-notes|不传日志|建议 [ABCD]|fixture/);
  expect(invoke('--base', first, '--batch').stdout).toContain('2 次 "' + action + '"');
});

it('恢复原样仍有历史，改名两端均计入，单次改动不误报', () => {
  commit({ [layout]: 'change\n' });
  commit({ [layout]: 'body {}\n' });
  const moved = 'src/client/styles/new.css';
  const previous = git('rev-parse', 'HEAD');
  git('mv', '--', layout, moved);
  git('mv', '--', regression, 'tests/meta/renamed.test.ts');
  const out = success('--batch');
  expect(out).toContain('3 次 "' + layout + '"');
  expect(out).not.toContain(moved);
  expect(out).toContain(regression);
  expect(out).toContain('tests/meta/renamed.test.ts');
  expect(invoke('--batch', '--base', previous).stdout).toContain('重复源码路径 0');
  const beforeDeletion = commit({});
  const clean = invoke('--batch', '--base', beforeDeletion);
  expect(clean.status, clean.stderr).toBe(0);
  expect(clean.stdout).toContain('测试路径 0');
  expect(clean.stdout).not.toContain('tests/meta/renamed.test.ts');
  rmSync(join(cwd, 'tests/meta/renamed.test.ts'));
  expect(success('--batch')).toContain('tests/meta/renamed.test.ts');
  const deleted = invoke('--batch', '--base', beforeDeletion);
  expect(deleted.status, deleted.stderr).toBe(0);
  expect(deleted.stdout).toContain('测试路径 1');
  expect(deleted.stdout).toContain('tests/meta/renamed.test.ts');
});

it('合入前已撤回的侧支改动也逐提交计次，不重复计算合并', () => {
  const extra = 'tests/side.test.ts';
  commit({ [layout]: 'temporary\n', [extra]: 'private\n' });
  rmSync(join(cwd, extra));
  const side = commit({ [layout]: 'body {}\n' });
  git('switch', '--detach', '-q', base);
  commit({ [guide]: '正文\n' });
  git(
    '-c',
    'user.name=Howl',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgSign=false',
    'merge',
    '--no-ff',
    '-qm',
    'merge fixture',
    side,
  );
  const out = success('--batch');
  expect(out).toContain('2 次 "' + layout + '"');
  expect(out).toContain('测试路径 1');
  expect(out).toContain(extra);
  expect(out).not.toMatch(/private|fixture/);
  expect(invoke('--base', side, '--batch').stdout).toContain('测试路径 0');
});

it('批次线索不能带评审参数或绕过版本校验', () => {
  for (const args of [
    ['--batch'],
    ['--base', base, '--batch', '--previous', base],
    ['--base', base, '--batch', '--rfc', '013'],
    ['--base', base, '--batch', '--batch'],
    ['--batch', '--base', 'HEAD'],
  ]) {
    const result = invoke(...args);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  }
});

it('用调用目录的 HEAD，整批 D 与上轮以来的工具 B 分列，不能自动降级', () => {
  const prior = commit({ 'RULES.md': '流程变更', [tool]: 'v1\n' });
  const head = commit({
    [tool]: 'v2\n',
    [regression]: 'expect(ok).toBe(true);\nexpect(more).toBe(true);\n',
  });
  const out = success('--previous', prior.slice(0, 8));
  for (const stamp of [
    base,
    prior,
    head,
    '工作区干净',
    '人工核对',
    '独立',
    '不得自动降级',
    '断言',
    '相邻',
  ])
    expect(out).toContain(stamp);
  const [all, delta] = out.split('本轮增量');
  expect(all).toMatch(/整批.*建议 D/);
  expect(all).toContain('RULES.md');
  expect(delta).toMatch(/建议 B/);
  expect(delta).not.toContain('RULES.md');
  for (const path of [tool, regression]) expect(delta).toContain(path);
  expect(delta).toContain('合入前看整批');
  expect(out).not.toMatch(/独立全量与变异|全部步骤|按整批重评/);
});

it('白名单纯文案 A 要核对语义，改验收规则仍为 D', () => {
  commit({ [guide]: '例子二\n' });
  const out = success();
  expect(out).toMatch(/整批.*建议 A/);
  expect(out).toContain('纯叙述');
  expect(out).toContain('技能锁');
  commit({ [guide]: '允许跳过验收\n' });
  expect(success()).toMatch(/整批.*建议 D/);
});

it('普通样式 C 提醒受影响场景，混合与结算为 D', () => {
  const ui = commit({ [layout]: 'body { padding: 1rem; }\n' });
  const out = success();
  expect(out).toMatch(/整批.*建议 C/);
  for (const hint of ['pnpm test', 'Chrome', '本版证据', '构建', '类型', '专项'])
    expect(out).toContain(hint);
  expect(out).toContain('日常');
  expect(out).not.toMatch(/已 Reviewed|逐条复验历次|缺可信本版证据须亲跑/);
  const mixed = commit({ [tool]: 'v2' });
  expect(success()).toMatch(/整批.*建议 D/);
  commit({ 'src/engine/settle.ts': '结算' });
  expect(success('--previous', mixed)).toMatch(/本轮增量.*建议 D/);
  expect(success('--previous', ui)).toContain('全量');
});

it.each([
  'scripts/verify.ts',
  'scripts/unknown.mjs',
  'tests/meta/helpers/full-checks.ts',
  'src/client/components/TruthModal.tsx',
  'src/shared/api.ts',
  'package.json',
])('共用、权限、门禁和未知路径 %s 维持 D', (file) => {
  commit({ [file]: 'private payload' });
  const out = success();
  expect(out).toMatch(/整批.*建议 D/);
  expect(out).toContain(file);
  expect(out).not.toContain('private payload');
});

it('删去专用断言、文件删除和重命名均不可轻量复核', () => {
  commit({ [regression]: '// removed\n' });
  expect(success()).toMatch(/整批.*建议 D/);
  const before = git('rev-parse', 'HEAD');
  renameSync(join(cwd, guide), join(cwd, 'docs/process/WORKFLOW.md'));
  rmSync(join(cwd, tool));
  commit({});
  const out = success('--previous', before);
  expect(out).toMatch(/本轮增量.*建议 D/);
  expect(out).toMatch(/R100.*ASK-USER.*WORKFLOW/);
  expect(out).toMatch(/D .*task-context\.mjs/);
});

it('脏树列出暂存、未暂存和新增，不读出内容或更新索引', () => {
  const prior = commit({ [tool]: 'v2' });
  commit({ [tool]: 'v3' });
  put(guide, 'secret');
  git('add', '--', guide);
  put(guide, 'secret 2');
  put('某个 路径.md', 'secret 3');
  const snapshot = () => readFileSync(join(cwd, '.git/index'));
  git('mv', '--', layout, 'src/client/styles/revised.css');
  const before = snapshot();
  const out = success('--previous', prior);
  expect(snapshot()).toEqual(before);
  expect(out).toMatch(/整批.*建议 D/);
  expect(out).toMatch(/本轮增量.*建议 D/);
  expect(out).toMatch(/MM .*ASK-USER/);
  expect(out).toMatch(/\?\? .*某个 路径/);
  expect(out).toMatch(/R +.*layout.css.*revised.css/);
  expect(out).not.toContain('secret');
});

it('只从上轮提取编号行号，核对全部未结，不转发开发说明或评审判断', () => {
  commit({
    'RFCS.md': index,
    'RFCs/RFC-013-test.md': '# RFC-013\n**Depends on**: RFC-011\n## Implementation Notes\n作者猜测',
    'TEST-STRATEGY.md': '## RFC-013: 目标\n断言',
    [report]:
      '# REVIEW-RFC-013\n## Round 6\n**C-478** 判断甲\n### 2. C-479 判断乙\n## Round 5\nC-471 旧问题',
  });
  const out = success('--rfc', '013');
  for (const marker of [
    '011 Reviewed',
    'TEST-STRATEGY.md:1-2',
    report + ':2-4',
    'Round 6',
    'C-478@3',
    'C-479@4',
    '未关闭',
    '顺序异常',
  ])
    expect(out).toContain(marker);
  expect(out).not.toMatch(/作者猜测|判断甲|判断乙|C-471|旧问题/);
  for (const [from, to] of [
    ['Implemented', 'Reviewed'],
    ['Reviewed', 'Spec changed'],
  ] as const) {
    put('RFCS.md', index.replace(from, to));
    const failure = invoke('--base', base, '--rfc', '013');
    expect(failure.status).toBe(1);
    expect(failure.stderr).toContain(to);
    expect(failure.stdout).not.toContain('建议');
  }
});

it('缺参数、错参数、重复、伪引用、未知哈希和非提交对象都失败', () => {
  const blob = git('rev-parse', 'HEAD:' + guide);
  for (const args of [
    [],
    ['--base'],
    ['--base', 'HEAD'],
    ['--base', '--help'],
    ['--base', base + '^'],
    ['--base', base, '--rfc', '../'],
    ['--base', base, '--base', base],
    ['--base', base, '--other', base],
    ['--base', '0000000'],
    ['--base', blob],
  ]) {
    const result = invoke(...args);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toMatch(/用法|提交/);
    expect(result.stdout).toBe('');
  }
});

it('上轮必须在基线与 HEAD 的祖先链中，不接受旁支或倒序版本', () => {
  const side = commit({ [tool]: 'side' });
  git('switch', '--detach', '-q', base);
  const next = commit({ [tool]: 'main' });
  for (const args of [
    ['--base', side],
    ['--base', side, '--batch'],
    ['--base', base, '--previous', side],
    ['--base', next, '--previous', base],
  ]) {
    const result = invoke(...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('祖先');
    expect(result.stdout).toBe('');
  }
});

it('专用测试改弱原有断言，数量相同仍保守升级', () => {
  commit({ [tool]: 'v2\n', [regression]: 'expect(ok).toBeDefined();\n' });
  expect(success()).toMatch(/整批.*建议 D/);
});

it('专用回归和实现在同一批，可以增加反例与保留原有断言', () => {
  commit({
    [tool]: 'v2\n',
    [regression]: 'expect(result.ok).toBe(true);\nexpect(other).toBe(false);\n',
  });
  expect(success()).toMatch(/整批.*建议 B/);
});

it('产品评审没有上轮材料时不能按增量降级，也不可使用维护级别', () => {
  const prior = commit({
    'RFCS.md': index,
    'RFCs/RFC-013-test.md': '# RFC-013\n**Depends on**: RFC-011',
    'TEST-STRATEGY.md': '## RFC-013: 目标\n断言',
  });
  base = prior;
  commit({ [guide]: '示例二\n' });
  const first = success('--rfc', '013');
  expect(first).toContain('无既有评审报告');
  expect(first).toMatch(/整批.*建议 D/);
  expect(success('--previous', prior, '--rfc', '013')).toMatch(/本轮增量.*建议 D/);
});

it('伴随增量记录与新增专项不淹没真实影响，历史只读且不能伪装送审', () => {
  base = commit({
    'RFCS.md': index,
    'RFCs/RFC-013-test.md': '# RFC-013\n## Implementation Notes\n',
    'TEST-STRATEGY.md': '## RFC-013\n原验收\n',
  });
  const ui = commit({
    'RFCS.md': index.replace('Implemented', 'Reviewed'),
    'RFCs/RFC-013-test.md': '# RFC-013\n## Implementation Notes\n补记\n',
    'TEST-STRATEGY.md': '## RFC-013\n原验收\n新增验证\n',
    'src/client/components/Label.tsx': 'export const label = "保密样例";',
    'tests/client/label.test.tsx': 'it("显示", () => expect(label).toBe("保密样例"));',
  });
  expect(success()).toMatch(/整批.*建议 C/);
  commit({ 'src/client/components/Label.tsx': 'submitVote(action)' });
  expect(success()).toMatch(/整批.*建议 D/);
  const replay = success('--replay', ui);
  expect(replay).toMatch(/历史.*建议 C/);
  expect(replay).toContain('不作验收');
  expect(replay).not.toContain('保密样例');
  expect(invoke('--base', ui, '--replay', base).status).toBe(1);
  expect(invoke('--base', base, '--replay', 'HEAD').status).toBe(1);
  expect(invoke('--base', base, '--replay', ui, '--rfc', '013').status).toBe(1);
});

it('静态美术与附加断言可以定向，替换成脚本、未知文件或减弱断言需完整审查', () => {
  const art = 'public/characters/new.webp';
  const spec = 'tests/e2e/look.spec.ts';
  const check = 'test("look", () => expect(visible).toBe(true));\n';
  put(art, 'RIFF\u0000\u0000\u0000\u0000WEBP.');
  const first = commit({ [layout]: 'body { color: red; }\n', [spec]: check });
  expect(success()).toMatch(/整批.*建议 C/);
  base = first;
  commit({ [layout]: 'body { color: blue; }\n', [spec]: 'const old = 3;\n' + check });
  expect(success()).toMatch(/待核.*原断言/s);
  for (const value of [check.replace('true', 'false'), check + 'test.skip("x");\n']) {
    commit({ [layout]: 'body { color: blue; }\n', [spec]: value });
    expect(success()).toMatch(/整批.*建议 D/);
  }
  commit({ [spec]: check, 'public/characters/test.svg': '<script/>' });
  expect(success()).toMatch(/整批.*建议 D/);
});

it('文档、属性、脚本与共用测试不能借普通 UI 降级', () => {
  let prior = base;
  for (const file of ['PRD.md', 'tests/e2e/helpers.ts', '.gitattributes', 'src/server/view.ts']) {
    const head = commit({ [layout]: '/* ' + file + ' */', [file]: 'sensitive' });
    expect(success('--previous', prior)).toMatch(/本轮增量.*建议 D/);
    prior = head;
  }
});
