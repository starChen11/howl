import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { verify } from '../../scripts/verify';

let root: string;
const steps: string[] = [];
function write(file: string, value = 'ok') {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'howl verify '));
  steps.length = 0;
  write('src/index.ts');
  write('dist/client/index.html', '旧产物');
  write('dist/server/index.js', '旧产物');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(args: readonly string[]) {
  steps.push(args.join(' '));
  if (args[0] === 'test') {
    write('dist/client/index.html');
    write('dist/server/index.js');
  }
  return 0;
}

it('只复用本轮构建，独立测完首屏才运行完整 Chrome 入口', () => {
  expect(verify(root, run)).toBe(0);
  expect(steps).toEqual(['test', 'exec playwright test -c playwright.perf.config.ts', 'test:e2e']);
});

it.each([1, 2, 3])('第 %i 步失败后原样返回退出码，不继续执行', (n) => {
  expect(verify(root, (args) => run(args) || (steps.length === n ? 17 : 0))).toBe(17);
  expect(steps).toHaveLength(n);
});

it('目录里已有两份旧入口，跳过构建仍然失败', () => {
  expect(() => verify(root, () => 0)).toThrow(/dist/);
});

it.each(['src/index.ts', 'dist/client/index.html', 'dist/server/index.js'])(
  '首屏运行中改写 %s 会阻止后续验证',
  (path) => {
    expect(() =>
      verify(root, (args) => {
        run(args);
        if (steps.length === 2) write(path, 'changed');
        return 0;
      }),
    ).toThrow(/变更/);
    expect(steps).toHaveLength(2);
  },
);
