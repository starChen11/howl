#!/usr/bin/env node
// `pnpm test:e2e` 的入口。
//
// Playwright 在没有用例时默认以退出码 1 失败。`--pass-with-no-tests` 能让它退出 0，但它
// **一声不响**就成功了——事后无法区分「跑过了」和「一个用例都没有」。RFC-001 §4 与
// AC-15 要求退出码 0 且打印 skipped，所以这里先自己判断一遍再转交。
//
// `TEST-6` 的 Playwright 覆盖要求从 RFC-012（首个用户可见功能）起生效。

import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E_DIR = fileURLToPath(new URL('../tests/e2e', import.meta.url));

const SPEC_PATTERN = /\.(spec|test)\.(ts|tsx|js|mjs)$/;

function hasSpecs(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  return entries.some((entry) =>
    entry.isDirectory() ? hasSpecs(join(dir, entry.name)) : SPEC_PATTERN.test(entry.name),
  );
}

if (!hasSpecs(E2E_DIR)) {
  console.log('skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）');
  process.exit(0);
}

// 全量项目由 playwright.config.ts 定义。直接用 Node 启动本地 CLI，保留 --list、
// --project 等参数边界，路径含空格时也无需 Windows 的 .cmd 或 shell 转义。
const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
const args = process.argv.slice(2);
// 用固定顺序穿插各文件，避免所有占用同一把锁的长对局都排在队尾。显式指定的顺序优先。
if (!args.some((arg) => arg === '--shuffle' || arg.startsWith('--shuffle='))) {
  args.unshift('--shuffle=42');
}
const child = spawn(process.execPath, [cli, 'test', ...args], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  stdio: 'inherit',
});

child.on('close', (code) => {
  process.exitCode = code ?? 1;
});
