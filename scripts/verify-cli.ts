import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verify } from './verify';

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('请使用 pnpm verify');
const root = fileURLToPath(new URL('..', import.meta.url));
process.exitCode = verify(root, (args) => {
  const start = performance.now();
  const result = spawnSync(process.execPath, [pnpm, ...args], {
    cwd: root,
    stdio: 'inherit',
    env: args[0] === 'test' ? { ...process.env, HOWL_REPORT_BUILD_DIGEST: '1' } : process.env,
  });
  if (result.error) throw result.error;
  const elapsed = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`[verify] pnpm ${args.join(' ')} · ${elapsed}s · ${result.status ?? result.signal}`);
  return result.status ?? 1;
});
