import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers/run';

const cwd = mkdtempSync(join(tmpdir(), 'howl 定位 '));
const script = join(REPO_ROOT, 'scripts/task-context.mjs');
const review = 'reviews/REVIEW-RFC-013.md';
const spec = 'RFCs/RFC-013-test.md';
const plan = 'TEST-STRATEGY.md';
const index = 'RFCS.md';
const files = {
  [index]: `## 2. 状态总表
| RFC | 标题 | Status |
|---|---|---|
| [RFC-011](RFCs/RFC-011-player.md) | 原依赖 | Reviewed |
| [RFC-013](RFCs/RFC-013-test.md) | 测试 | Implemented |
## 3. 依赖
| RFC | 直接前置 |
|---|---|
| RFC-013 | 011 |
## 8. Open conflicts
## 10. 交付
### 8.216 当前轮次
| C-478 | 013 阻塞。末票跨夜 |
`,
  [review]:
    '# REVIEW-RFC-013\n首轮\n## Round 6 -- 2026-12-17\nC-478 诊断勿输出\n## Round 5 -- 2026-12-16\nC-471 已关闭\n',
  [spec]:
    '# RFC-013\n**Depends on**: RFC-011\n## 8. Implementation Notes\n历史\n## 9. 授权条件\n保护\n',
  [plan]: '## RFC-013: 末票\n计划与断言\n## 变更历史\n旧记录\n',
};

function git(...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function put(file: string, text: string) {
  writeFileSync(join(cwd, file), text);
}

function invoke(role = 'worker', id = '013', ...extra: string[]) {
  return spawnSync(process.execPath, [script, '--rfc', id, '--role', role, ...extra], {
    cwd,
    encoding: 'utf8',
  });
}

function success(role?: string) {
  const result = invoke(role);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

beforeAll(() => {
  git('init', '-q');
  mkdirSync(join(cwd, 'RFCs'));
  mkdirSync(join(cwd, 'reviews'));
  for (const [file, value] of Object.entries(files)) put(file, value);
  git('add', '--', ...Object.keys(files));
  git(
    '-c',
    'user.name=Howl Test',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgSign=false',
    '-c',
    'core.hooksPath=empty-hooks',
    'commit',
    '-qm',
    'fixture',
  );
});

beforeEach(() => {
  for (const [file, value] of Object.entries(files)) put(file, value);
});
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

it('按数字定位最新轮次，覆盖历史之后的冲突和实施记录后的授权章节', () => {
  const out = success();
  for (const term of [
    'RFC-013',
    '011 Reviewed',
    'Implemented',
    'Round 6',
    '8.216',
    'C-478',
    'TEST-STRATEGY.md:1-2',
    'RFCs/RFC-013-test.md:5',
    '授权',
  ]) {
    expect(out).toContain(term);
  }
  expect(out).not.toMatch(/诊断勿输出|C-471|已获批/);
  expect(out.length).toBeLessThan(1600);
});

it('仅定位原文，按角色区分责任，独立评审不带开发结论', () => {
  expect(success('lead')).toContain('审批');
  const survey = success('explorer');
  expect(survey).toContain('只读');
  expect(survey).not.toContain('本轮提及');
  expect(survey.length).toBeLessThan(success('worker').length);
  expect(success('worker')).toContain('局部');
  expect(success('reviewer')).toContain('独立');
  expect(success('reviewer')).not.toMatch(/诊断勿输出|本轮提及/);
});

it('首轮没有标准标题仍能定位，有阻塞时不把旧状态当通过', () => {
  put(review, '# RFC-013 评审\n初次评审 C-478\n');
  put(index, files[index].replace('Implemented', 'Changes requested'));
  const out = success();
  expect(out).toContain('首轮');
  expect(out).toContain('C-478');
  expect(out).toContain('Changes requested');
  expect(invoke('reviewer').status).not.toBe(0);
});

it('忽略代码示例内的伪标题，兼容尚未开工的正式状态', () => {
  put(index, files[index].replace('Implemented', 'Not started'));
  put(review, files[review] + '\n```md\n## Round 99 -- 示例\n```\n');
  expect(success()).toContain('Round 6');
});

it('后文引用较多时保留本轮发现的位置，不猜测是否关闭', () => {
  put(
    review,
    '# RFC-013 评审\n## Round 1 -- 2026-12-27\n**C-473 · 发现**\nC-1 C-2 C-3 C-4 C-5 C-6 C-7 C-8 C-9',
  );
  expect(success()).toContain('C-473@3');
});

it('没有旧报告的首次评审可定位，已评审却缺报告须停止', () => {
  rmSync(join(cwd, review));
  expect(success('reviewer')).toContain('无既有评审报告');
  put(index, files[index].replace('Implemented', 'Reviewed'));
  expect(invoke().status).toBe(1);
});

it.each([
  [index, files[index].replace('| 011 |', '| 012 |'), '前置'],
  [index, files[index].replace('Reviewed', 'Spec changed'), '011'],
  [
    index,
    files[index].replace(
      '## 3.',
      '| [RFC-013](RFCs/RFC-013-test.md) | 重复 | Implemented |\n## 3.',
    ),
    '013',
  ],
  [spec, files[spec].replace('RFC-011', 'unknown'), 'Depends'],
  [index, files[index].replace('标题 | Status', 'Status | Status'), 'Status'],
  [plan, files[plan].replace('计划与断言', '| Criterion | Test |\n|---|---|'), '测试'],
  [review, files[review] + '## Round 6 -- 重复\n', 'Round'],
  [plan, files[plan].replace('计划与断言', ' '), '测试'],
  [plan, files[plan] + '## RFC-013: 重复\n新计划', '测试'],
])('遇到 %s 歧义或缺失时明确失败', (file, content, hint) => {
  put(file, content);
  const result = invoke();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(hint);
});

it.each([
  [review, files[spec], '评审标题'],
  [review, files[spec].replace('# RFC-013\n', '# REVIEW · RFC-013 · Round 1\n '), '评审标题'],
  [spec, files[spec].replace('# RFC-013', '# REVIEW-RFC-013'), '规格标题'],
  [review, files[spec].replace('# RFC-013', '# RFC-013 评审'), '评审标题'],
  [spec, files[spec].replace('# RFC-013', '# RFC-012'), '规格标题'],
  [spec, files[spec].replace('# RFC-013', ''), '规格标题'],
  [spec, files[spec] + '# RFC-013\n', '规格标题'],
  [review, files[review].replace('# REVIEW-RFC-013', '# REVIEW-RFC-012'), '评审标题'],
  [review, files[review].replace('# REVIEW-RFC-013', '# REVIEW · RFC-011 · Round 1'), '评审标题'],
  [review, '# RFC-013 评审\n---\n| 依据 | 结果 |\n|---|---|\n', '评审内容'],
  [review, '# RFC-013 评审\n', '评审内容'],
  [review, '# RFC-013 评审\n## Round 1\n<!-- 旧记录 -->\n', '评审内容'],
  [plan, files[plan].replace('计划与断言', '| 标准 | 场景 |\n|---|---|\n'), '测试'],
  [plan, files[plan].replace('计划与断言', '<!-- 计划待补 -->'), '测试'],
  [plan, files[plan].replace('计划与断言', '<!--\n## RFC-016: 示例\n覆盖一项\n-->'), '测试'],
])('错置或没有实质内容的 %s 不得成为当前依据', (file, content, hint) => {
  put(file, content);
  const result = invoke();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(hint);
});

it('标题括号解释关联里程碑，不会替换或伪造主编号', () => {
  put(spec, files[spec].replace('# RFC-013', '# RFC-013 · 真相（RFC-012 里程碑 B）'));
  expect(success()).toContain('RFC-013');
  put(spec, files[spec].replace('# RFC-013', '# RFC-012 · 真相（RFC-013 里程碑 B）'));
  expect(invoke().status).toBe(1);
});

it('006 的越号裁决只覆盖 007，不能吞掉额外前置', () => {
  const idx = files[index]
    .replaceAll('013', '006')
    .replaceAll('011', '004')
    .replace('## 3.', '| [RFC-007](RFCs/RFC-007-player.md) | 前置 | Reviewed |\n## 3.')
    .replace('| 004 |', '| 004, 007 |');
  const heading =
    '\n### 8.12 RFC-006 / RFC-007（C-40）\n| # | 冲突 | 处理 | 状态与痕迹 |\n|---|---|---|---|\n';
  const decision =
    '按用户裁决改顺序：**RFC-007 只依赖 RFC-005；RFC-006 依赖 RFC-004 + RFC-007**。同步改 `RFCS.md` §1 的依赖图与 §3 的依赖表';
  const row =
    '| **C-40** | RFC-006 和 RFC-007 的顺序 | ' + decision + ' | RFC-006、RFC-007 已处理 |\n';
  put(index, idx + heading + row);
  put(plan, files[plan].replace('013', '006'));
  const path = 'RFCs/RFC-006-test.md';
  const base =
    '# RFC-006\n**Depends on**: RFC-004\n**Forward contract**: 投影契约来自 RFC-007（RFC-007 已交付）';
  put(path, base);
  try {
    expect(invoke('lead', '006').status).toBe(0);
    put(path, base + '、RFC-008');
    expect(invoke('lead', '006').status).toBe(1);
    put(path, base);
    put(index, idx + heading + row.replace('**C-40**', 'C-40'));
    expect(invoke('lead', '006').status).toBe(0);
    const other = row.replace('RFC-004 + RFC-007', 'RFC-004 + RFC-008');
    const unrelated = other
      .replace('C-40', 'C-400 / C-41 ~ C-43')
      .replace('的顺序', '的顺序（参照 C-40）');
    put(index, idx + heading + row + unrelated);
    expect(invoke('lead', '006').status).toBe(0);
    for (const bad of [
      row + other.replace('C-40', 'C-41 / C-40'),
      row + other.replace('C-40', 'C-41、C-40、C-42'),
      row + other.replace('C-40', 'C-41 / C-40（顺序）').slice(2),
      row + other.replace('C-40', 'C-38 ~ C-41'),
      row + other.replace('C-40', 'C-44、C-41～C-39'),
      row + other.replace('C-40', 'C-40 / C-41'),
      row.replace('C-40', 'C-40-1'),
      row.replace('C-40', 'C-40 / C-41'),
      row.replace('C-40', 'C-40（已撤销）'),
      row.replace('C-40', 'c-40'),
      row.replace('**C-40**', 'C-40**'),
      row.trimEnd() + '待复核',
      '',
      row + row,
      row + row.replace(/^\| /, '').replace(decision, '相反裁决'),
      row + row.replace('C-40', 'C-40（顺序）').replace(decision, '待确认'),
      row.replace(decision, ''),
      row.replace(decision, '待裁决'),
      row.replace('RFC-004 + RFC-007', 'RFC-004 + RFC-008'),
    ]) {
      put(index, idx + heading + bad);
      const rejected = invoke('lead', '006');
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain('Forward');
    }
  } finally {
    rmSync(join(cwd, path));
  }
});

it('缺文件、越界参数和未知角色均不可执行，不回显任意输入', () => {
  rmSync(join(cwd, plan));
  for (const result of [
    invoke(),
    invoke('lead', '../private'),
    invoke('untrusted'),
    invoke('worker', '013', '--approve'),
  ]) {
    expect(result.status).toBe(1);
    expect(result.stderr).not.toMatch(/private|untrusted|--approve/);
  }
});

it('显示真实版本、材料差异和摘要，保留工作树和索引，隐藏无关文件名及原文', () => {
  const clean = success();
  put(index, files[index].replace('Implemented', 'Changes requested'));
  git('add', '--', index);
  put(review, files[review] + '诊断勿输出\n');
  put('private-note.txt', '诊断勿输出');
  const state = () => [
    git('status', '--porcelain'),
    git('diff'),
    git('diff', '--cached'),
    readFileSync(join(cwd, 'private-note.txt'), 'utf8'),
  ];
  const before = state();
  const out = success();
  expect(out).toContain(git('rev-parse', 'HEAD').trim());
  expect(out).toContain('暂存 1');
  expect(out).toContain('未暂存 1');
  expect(out).toContain('未跟踪 1');
  expect(out).toContain('Changes requested');
  expect(out).not.toMatch(/private-note|诊断勿输出/);
  expect(out.match(/材料 [a-f0-9]{64}/)?.[0]).toBeTruthy();
  expect(out.match(/材料 [a-f0-9]{64}/)?.[0]).not.toEqual(clean.match(/材料 [a-f0-9]{64}/)?.[0]);
  expect(state()).toEqual(before);
});
