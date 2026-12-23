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
  'services',
  '.prettierrc',
  '.prettierignore',
  'index.html',
  'package.json',
  'pnpm-lock.yaml',
]);
const config = /^(?:.*\.config\.[jt]s|tsconfig.*\.json)$/;

// 只核对本轮实际使用的输入和产物，排除本地 Python 环境与模型文件。
export function snapshot(root: string, dist = false) {
  const hash = createHash('sha256');
  const paths: string[] = [];
  function visit(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!dir && !inputs.has(entry.name) && !config.test(entry.name)) continue;
      if (dir === 'voice-pack' && !['manifest.json', 'wav'].includes(entry.name)) continue;
      if (dir === 'services' && entry.name !== 'voice') continue;
      if (dir === join('services', 'voice') && entry.name !== 'prepare_voice_pack.py') continue;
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

export function buildDigestPath(root: string) {
  return join(root, 'coverage', 'verify-dist.sha256');
}

/** test 内的 meta 已全新构建并扫描产物。首屏独占该产物，脚本对局另按自己的环境构建。 */
export function verify(root: string, run: (args: readonly string[]) => number): number {
  const before = snapshot(root);
  const checkInputs = () => {
    if (snapshot(root) !== before) throw new Error('验证期间源码或配置有变更，请在同一版本重跑');
  };
  const entries = ['dist/client/index.html', 'dist/server/index.js'].map((p) => join(root, p));
  for (const path of entries) rmSync(path, { force: true });
  // 只接收本次子进程在检查产物时记录的摘要，无论成功或失败都及时清理。
  const receipt = buildDigestPath(root);
  rmSync(receipt, { force: true });
  let dist: string;
  try {
    const test = run(['test']);
    if (test !== 0) return test;
    dist = readFileSync(receipt, 'utf8');
  } finally {
    rmSync(receipt, { force: true });
  }
  checkInputs();
  for (const path of entries) {
    if (!readFileSync(path).length) throw new Error('空的构建入口 ' + path);
  }
  if (snapshot(root, true) !== dist) throw new Error('构建检查后产物有变更');
  const perf = run(['exec', 'playwright', 'test', '-c', 'playwright.perf.config.ts']);
  if (perf !== 0) return perf;
  checkInputs();
  if (snapshot(root, true) !== dist) throw new Error('首屏测量期间构建产物有变更');
  const e2e = run(['test:e2e']);
  if (e2e === 0) checkInputs();
  return e2e;
}
