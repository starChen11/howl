#!/usr/bin/env node
// 校验 .dsh/skills/ 下的固化技能是否与 docs/process/SKILLS.lock.json 一致，
// 同时校验 Codex 的模型、评审角色与技能入口，以及 Antigravity 的挂载与插件。
//
//   node scripts/verify-skills.mjs            校验，不一致时退出码 1
//   node scripts/verify-skills.mjs --update   按当前技能内容重写 lock
//
// 只用 Node 内置模块，macOS 与 Windows 行为一致；不需要 bash、python 或第三方依赖。
// Node 18 及以上。

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = join(root, '.dsh', 'skills');
const lockPath = join(root, 'docs', 'process', 'SKILLS.lock.json');
const update = process.argv.includes('--update');
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 递归收集文件，返回相对路径（统一用 /），按字典序排序。 */
function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(relative(base, full).split(/[\\/]/).join('/'));
  }
  return out.sort();
}

const sha256 = (buf) => 'sha256:' + createHash('sha256').update(buf).digest('hex');

/** 从 SKILL.md 的 frontmatter 里取 name / description / metadata.version / metadata.source。 */
function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out = {};
  let inMetadata = false;
  for (const line of lines) {
    if (/^\S/.test(line)) inMetadata = /^metadata:/.test(line);
    const kv = line.match(/^(\s*)([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, indent, key, rawValue] = kv;
    const value = rawValue.trim().replace(/^["']|["']$/g, '');
    if (!indent) {
      if (key === 'name' || key === 'description') out[key] = value;
      continue;
    }
    if (inMetadata && (key === 'version' || key === 'source')) out[key] = value;
  }
  return out;
}

function collect() {
  if (!existsSync(skillsDir)) {
    console.error(`找不到目录：${skillsDir}`);
    process.exit(2);
  }
  const skills = {};
  const problems = [];
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (!KEBAB.test(name)) problems.push(`${name}: 目录名不是 kebab-case`);
    const dir = join(skillsDir, name);
    const files = walk(dir);
    if (!files.includes('SKILL.md')) {
      problems.push(`${name}: 缺少 SKILL.md（技能必须是 .dsh/skills/<name>/SKILL.md）`);
      continue;
    }
    const text = readFileSync(join(dir, 'SKILL.md'), 'utf8');
    const fm = parseFrontmatter(text);
    if (fm.name !== name)
      problems.push(`${name}: SKILL.md 的 name 是 "${fm.name}", 与目录名不一致`);
    skills[name] = {
      version: fm.version ?? null,
      source: fm.source ?? null,
      files: Object.fromEntries(files.map((f) => [f, sha256(readFileSync(join(dir, f)))])),
    };
  }
  return { skills, problems, count: Object.keys(skills).length };
}

const { skills, problems, count } = collect();

if (update) {
  const lock = {
    $comment:
      '固化技能的版本与校验和。改动 .dsh/skills/ 下任何文件后运行 node scripts/verify-skills.mjs --update 并提交本文件。',
    skillCount: count,
    skills,
  };
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  console.log(`已写入 ${relative(root, lockPath)}：${count} 个技能`);
  if (problems.length) {
    console.error('结构问题：');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  process.exit(0);
}

if (!existsSync(lockPath)) {
  console.error(`缺少 ${relative(root, lockPath)}；先运行 node scripts/verify-skills.mjs --update`);
  process.exit(2);
}

/** 校验 Antigravity 工作区桥接配置（只读，不改动 SKILLS.lock.json）。 */
function verifyAntigravityBridge() {
  const issues = [];
  const skillsJsonPath = join(root, '.agents', 'skills.json');
  if (!existsSync(skillsJsonPath)) {
    issues.push('.agents/skills.json: 文件缺失');
  } else {
    try {
      const cfg = JSON.parse(readFileSync(skillsJsonPath, 'utf8'));
      const entries = Array.isArray(cfg?.entries) ? cfg.entries : [];
      const mountsDsh = entries.some(
        (entry) => entry && typeof entry === 'object' && entry.path === '.dsh/skills',
      );
      if (!mountsDsh) {
        issues.push('.agents/skills.json: entries 缺少 path ".dsh/skills"');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      issues.push(`.agents/skills.json: JSON 解析失败（${msg}）`);
    }
  }

  const pluginJsonPath = join(root, '.agents', 'plugins', 'howl-workflow', 'plugin.json');
  if (!existsSync(pluginJsonPath)) {
    issues.push('.agents/plugins/howl-workflow/plugin.json: 文件缺失');
  } else {
    try {
      const manifest = JSON.parse(readFileSync(pluginJsonPath, 'utf8'));
      if (manifest?.name !== 'howl-workflow') {
        issues.push(
          `.agents/plugins/howl-workflow/plugin.json: name 应为 "howl-workflow"，当前为 ${JSON.stringify(manifest?.name)}`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      issues.push(`.agents/plugins/howl-workflow/plugin.json: JSON 解析失败（${msg}）`);
    }
  }

  const reviewer = '.agents/plugins/howl-workflow/agents/rfc-reviewer.md';
  const agentPath = join(root, reviewer);
  if (!existsSync(agentPath)) {
    issues.push(reviewer + ': 文件缺失');
  } else {
    const text = readFileSync(agentPath, 'utf8');
    const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) {
      issues.push('.agents/plugins/howl-workflow/agents/rfc-reviewer.md: 缺少 YAML frontmatter');
    } else {
      const fm = fmMatch[1];
      if (!/^name:\s*rfc-reviewer\s*$/m.test(fm)) {
        issues.push('rfc-reviewer.md: frontmatter 缺少 name: rfc-reviewer');
      }
      if (!/^subagent:\s*true\s*$/m.test(fm)) {
        issues.push('rfc-reviewer.md: frontmatter 缺少 subagent: true');
      }
      if (!/^mainAgent:\s*false\s*$/m.test(fm)) {
        issues.push('rfc-reviewer.md: frontmatter 缺少 mainAgent: false');
      }
      if (!/^tools:\s*\[.+\]\s*$/m.test(fm)) {
        issues.push('rfc-reviewer.md: frontmatter 缺少 tools 列表');
      }
      checkReviewerReferences(issues, reviewer, text.slice(fmMatch[0].length));
    }
  }

  return issues;
}

function checkReferences(issues, path, text, files, template) {
  // 入口以反引号、空白或中文标点分隔路径。保留斜杠和点号，避免误认旧目录和备份文件。
  const references = new Set(text.split(/[\s`"'，。、：；（）]+/u));
  for (const target of [...files, template]) {
    if (!references.has(target)) issues.push(`${path}: 缺少指向 ${target} 的入口`);
    else if (
      target !== template &&
      !statSync(join(root, target), { throwIfNoEntry: false })?.isFile()
    ) {
      issues.push(`${path}: 找不到文件 ${target}`);
    }
  }
}

function checkReviewerReferences(issues, path, instructions) {
  checkReferences(
    issues,
    path,
    instructions,
    [
      'AGENTS.md',
      'RFCS.md',
      '.dsh/skills/review-rfc/SKILL.md',
      'docs/process/REVIEW-PROMPT.md',
      'docs/process/SUBAGENT-REVIEW.md',
      'docs/process/TOOLING-TESTS.md',
    ],
    'reviews/REVIEW-RFC-<id>.md',
  );
}

/** 只检查本仓库声明的入口和关键字段。完整的 TOML 解析与加载由 Codex 自身完成。 */
function verifyCodexBridge() {
  const issues = [];
  function read(path) {
    try {
      return readFileSync(join(root, path), 'utf8');
    } catch (error) {
      issues.push(`${path}: 无法读取（${error.code}）`);
      return null;
    }
  }

  const configPath = '.codex/config.toml';
  const config = read(configPath);
  if (config !== null) {
    // 只读第一个 TOML 表之前的顶层声明，注释和其他表里的同名字段不算。
    const top = config.split(/^\s*\[/m, 1)[0];
    if (!/^\s*model\s*=\s*"gpt-6\.3-astra"\s*(?:#.*)?$/m.test(top)) {
      issues.push(`${configPath}: 顶层 model 应为 "gpt-6.3-astra"`);
    }
    if (!/^\s*features\.memories\s*=\s*false\s*(?:#.*)?$/m.test(top)) {
      issues.push(`${configPath}: 缺少 features.memories = false`);
    }
  }

  const rolePath = '.codex/agents/howl-reviewer.toml';
  const role = read(rolePath);
  if (role !== null) {
    if (!/^\s*name\s*=\s*"howl_reviewer"\s*$/m.test(role)) {
      issues.push(`${rolePath}: 评审角色名应为 howl_reviewer`);
    }
    if (!/^\s*description\s*=\s*"[^"\r\n]+"\s*$/m.test(role)) {
      issues.push(`${rolePath}: 缺少 description`);
    }
    const instructions = role.match(/^\s*developer_instructions\s*=\s*"""([\s\S]*?)"""\s*$/m)?.[1];
    if (!instructions?.trim()) issues.push(`${rolePath}: 缺少 developer_instructions`);
    else checkReviewerReferences(issues, rolePath, instructions);
  }

  const skillPath = '.agents/skills/howl-workflow/SKILL.md';
  const skill = read(skillPath);
  if (skill !== null) {
    const { name, description } = parseFrontmatter(skill);
    if (name !== 'howl-workflow' || !description) {
      issues.push(`${skillPath}: 需要 name: howl-workflow 与 description`);
    }
    checkReferences(
      issues,
      skillPath,
      skill,
      ['AGENTS.md', 'RFCS.md', 'docs/process/WORKFLOW.md', 'docs/process/SUBAGENT-REVIEW.md'],
      '.dsh/skills/<name>/SKILL.md',
    );
  }
  return issues;
}

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const findings = [...problems];

for (const [name, entry] of Object.entries(skills)) {
  const expected = lock.skills?.[name];
  if (!expected) {
    findings.push(`${name}: 出现在 .dsh/skills/ 但不在 lock 中（新增了技能？运行 --update）`);
    continue;
  }
  if (expected.version !== entry.version || expected.source !== entry.source) {
    findings.push(
      `${name}: 版本/来源与 lock 不一致（lock ${expected.version} ← 当前 ${entry.version}）`,
    );
  }
  for (const [file, hash] of Object.entries(entry.files)) {
    if (!(file in expected.files)) findings.push(`${name}/${file}: 新增文件，lock 中不存在`);
    else if (expected.files[file] !== hash)
      findings.push(`${name}/${file}: 内容被修改（哈希不匹配）`);
  }
  for (const file of Object.keys(expected.files ?? {})) {
    if (!(file in entry.files)) findings.push(`${name}/${file}: 文件缺失`);
  }
}

for (const name of Object.keys(lock.skills ?? {})) {
  if (!(name in skills)) findings.push(`${name}: lock 中有，但 .dsh/skills/ 下不存在`);
}

findings.push(...verifyCodexBridge(), ...verifyAntigravityBridge());

if (findings.length) {
  console.error(`固化技能或 Codex / Antigravity 桥接校验失败（${findings.length} 项）：`);
  for (const f of findings) console.error('  - ' + f);
  console.error('\n桥接问题请修复对应入口。只有按流程升级固化技能时才使用 --update。');
  process.exit(1);
}

console.log(`OK：${count} 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过`);
