import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const inputs = new Set([
  'src',
  'public',
  'configs',
  'scripts',
  'tests',
  'voice-pack',
  '.prettierrc',
  '.prettierignore',
  'index.html',
  'package.json',
  'pnpm-lock.yaml',
]);
const config = /^(?:.*\.config\.[jt]s|tsconfig.*\.json)$/;

// 只在本次进程内比较输入与产物。不会把上一次的通过结果留给下一次。
export function snapshot(root: string, dist = false) {
  const hash = createHash('sha256');
  const paths: string[] = [];
  function visit(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!dir && !inputs.has(entry.name) && !config.test(entry.name)) continue;
      if (dir === 'voice-pack' && entry.name !== 'manifest.json') continue;
      const name = join(dir, entry.name);
      if (entry.isDirectory()) visit(name);
      else paths.push(name);
    }
  }
  visit(dist ? 'dist' : '');
  for (const path of paths.sort()) {
    const data = readFileSync(join(root, path));
    hash.update(JSON.stringify([path, data.length])).update(data);
  }
  return hash.digest('hex');
}

/** test 内的 meta 已全新构建并扫描产物。首屏独占该产物，脚本对局另按自己的环境构建。 */
export function verify(root: string, run: (args: readonly string[]) => number): number {
  const before = snapshot(root);
  const checkInputs = () => {
    if (snapshot(root) !== before) throw new Error('验证期间源码或配置有变更，请在同一版本重跑');
  };
  const entries = ['dist/client/index.html', 'dist/server/index.js'].map((p) => join(root, p));
  for (const path of entries) rmSync(path, { force: true });
  const test = run(['test']);
  if (test !== 0) return test;
  checkInputs();
  for (const path of entries) {
    if (!readFileSync(path).length) throw new Error('空的构建入口 ' + path);
  }
  const dist = snapshot(root, true);
  const perf = run(['exec', 'playwright', 'test', '-c', 'playwright.perf.config.ts']);
  if (perf !== 0) return perf;
  checkInputs();
  if (snapshot(root, true) !== dist) throw new Error('首屏测量期间构建产物有变更');
  const e2e = run(['test:e2e']);
  if (e2e === 0) checkInputs();
  return e2e;
}
