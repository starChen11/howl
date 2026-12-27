import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import e2e from '../../playwright.config';
import perf from '../../playwright.perf.config';

import { copyFixture } from '../helpers/copy-fixture';
import { pnpm, REPO_ROOT, run } from './helpers/run';

const sandbox = mkdtempSync(join(tmpdir(), 'howl 工作区 '));

afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

function copy(relative: string): void {
  copyFixture(join(REPO_ROOT, relative), join(sandbox, relative));
}

it('Node 子进程保留脚本路径和参数中的空格', async () => {
  const script = join(sandbox, 'read args.mjs');
  writeFileSync(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  const result = await run('node', [script, '甲 乙', 'two words']);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual(['甲 乙', 'two words']);
});

it('中文空格路径下保留嵌套夹具的字节，改副本不会影响原件', () => {
  const source = join(sandbox, '原件 1');
  const target = join(sandbox, '副本 2');
  const file = join('子目录', '样例.bin');
  const bytes = Buffer.from([0, 255, 13, 10]);
  mkdirSync(join(source, '子目录'), { recursive: true });
  writeFileSync(join(source, file), bytes);
  copyFixture(source, target);
  expect(readFileSync(join(target, file))).toEqual(bytes);
  writeFileSync(join(target, file), 'changed');
  expect(readFileSync(join(source, file))).toEqual(bytes);
});

function nodeScript(relative: string) {
  const result = spawnSync(process.execPath, [relative], { cwd: sandbox, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

describe('RFC-001 / RFC-016 · Playwright 跨平台命令', () => {
  it('端到端和性能测试都只用本机 Google Chrome', () => {
    for (const config of [e2e, perf]) {
      expect(config.projects).toHaveLength(1);
      expect(config.projects?.[0]?.use?.channel).toBe('chrome');
    }
  });

  // --list 使用真实配置和用例，不占用端口。浏览器实跑由独立门禁负责。
  async function listChrome(command: string, ...options: string[]) {
    // 首次转译会同时写源码映射。让每个命令使用独立的空缓存，保留逐行精确比较。
    const cache = mkdtempSync(join(sandbox, 'playwright-'));
    const result = await pnpm([command, '--list', ...options], {
      env: { PLAYWRIGHT_TRANSFORM_CACHE_DIR: cache },
    });
    expect(result.code, result.stderr).toBe(0);
    const cases = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^\[.+?\] › /.test(line));
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.filter((line) => !line.startsWith('[chromium] › '))).toEqual([]);
    return cases;
  }

  it('两个入口和显式选择的 Chrome 清单一致，保留主路径和语音专项', async () => {
    // 三个 CLI 入口各自真正启动并收集用例，仅读清单，不构建或占用端口。
    const [expected, alias, selected] = await Promise.allSettled([
      listChrome('test:e2e'),
      listChrome('test:e2e:all'),
      listChrome('test:e2e', '--project=chromium'),
    ]).then((results) =>
      results.map((entry) => {
        if (entry.status === 'rejected') throw entry.reason;
        return entry.value;
      }),
    );
    if (!expected) throw new Error('缺少 Chrome 清单');
    const titles = expected.join('\n');
    expect(titles).toMatch(/browsers\.spec\.ts:.*主路径：开始一局 → 发言 → 投票/);
    expect(titles).toContain('voice.spec.ts');
    expect(titles).toContain('voice-tts.spec.ts');
    expect(titles).toContain('voice-input.spec.ts');
    expect(alias).toEqual(expected);
    expect(selected).toEqual(expected);
  });

  it('不存在的项目会让上层命令失败', async () => {
    const result = await pnpm(['test:e2e', '--list', '--project=missing-engine']);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('missing-engine');
  });

  it('空用例目录仍明确打印 skipped，且不要求安装 Playwright', () => {
    copy('scripts/test-e2e.mjs');
    mkdirSync(join(sandbox, 'tests/e2e'), { recursive: true });
    const result = nodeScript('scripts/test-e2e.mjs');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('skipped');
  });
});

const CONFIG = '.codex/config.toml';
const REVIEWER = '.codex/agents/howl-reviewer.toml';
const PLUGIN_REVIEWER = '.agents/plugins/howl-workflow/agents/rfc-reviewer.md';
const ROUTER = '.agents/skills/howl-workflow/SKILL.md';
const VERIFY = 'scripts/verify-skills.mjs';

describe('固化技能与运行时入口', () => {
  beforeAll(() => {
    for (const path of [VERIFY, '.dsh/skills', 'docs/process', '.agents', 'AGENTS.md', 'RFCS.md']) {
      copy(path);
    }
    copy(CONFIG);
    copy(REVIEWER);
  });

  it('临时目录不依赖本机安装的 Codex 或 node_modules', () => {
    const result = nodeScript(VERIFY);
    expect(result.status, result.stderr).toBe(0);
  });

  it('同名目录不能冒充入口所需的文件', () => {
    const path = 'docs/process/WORKFLOW.md';
    const target = join(sandbox, path);
    rmSync(target);
    mkdirSync(target);
    try {
      const result = nodeScript(VERIFY);
      expect(result.status, result.stderr).toBe(1);
      expect(result.stderr).toContain(ROUTER);
      expect(result.stderr).toContain(path);
    } finally {
      rmSync(target, { recursive: true });
      copy(path);
    }
  });

  it.each([CONFIG, REVIEWER, ROUTER])('缺少 %s 会定位文件并拒绝通过', (path) => {
    rmSync(join(sandbox, path));
    try {
      const result = nodeScript(VERIFY);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path);
    } finally {
      copy(path);
    }
  });

  it.each([
    [CONFIG, 'gpt-6.3-astra', 'unknown-model'],
    [CONFIG, 'features.memories = false', 'features.memories = true'],
    [REVIEWER, 'howl_reviewer', 'wrong_role'],
    [REVIEWER, 'docs/process/REVIEW-PROMPT.md', 'missing.md'],
    [REVIEWER, 'docs/process/REVIEW-PROMPT.md', 'docs/process/REVIEW-PROMPT.md.old'],
    [REVIEWER, 'docs/process/TOOLING-TESTS.md', 'docs/process/MISSING.md'],
    [REVIEWER, 'reviews/REVIEW-RFC-<id>.md', 'old/reviews/REVIEW-RFC-<id>.md'],
    [REVIEWER, 'RFCS.md', 'OLD-RFCS.md'],
    [PLUGIN_REVIEWER, 'docs/process/SUBAGENT-REVIEW.md', 'old/docs/process/SUBAGENT-REVIEW.md'],
    [PLUGIN_REVIEWER, 'docs/process/REVIEW-PROMPT.md', 'docs/process/REVIEW-PROMPT.md.old'],
    [ROUTER, 'name: howl-workflow', 'name: wrong-skill'],
    [ROUTER, 'docs/process/WORKFLOW.md', 'old/docs/process/WORKFLOW.md'],
    [ROUTER, 'RFCS.md', 'old/RFCS.md'],
    [ROUTER, '.dsh/skills/<name>/SKILL.md', 'other/<name>/SKILL.md'],
    [ROUTER, '.dsh/skills/<name>/SKILL.md', '.dsh/skills/<name>/SKILL.md.old'],
    ['.agents/skills.json', '.dsh/skills', 'other'],
    ['docs/process/SKILLS.lock.json', 'sha256:', 'changed:'],
  ] as const)('识别 %s 中从 %s 改成 %s 的失效引用', (path, original, replacement) => {
    const target = join(sandbox, path);
    const source = readFileSync(target, 'utf8');
    expect(source).toContain(original);
    writeFileSync(target, source.replaceAll(original, replacement));
    try {
      const result = nodeScript(VERIFY);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path.endsWith('.lock.json') ? '哈希' : path);
    } finally {
      copy(path);
    }
  });
});
