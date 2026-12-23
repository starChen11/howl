import { writeFileSync } from 'node:fs';
import type { TestProject } from 'vitest/node';

import { buildDigestPath, snapshot } from '../../../scripts/verify';
import { prepareChecks, runCheck } from './full-checks';
import { REPO_ROOT } from './run';

export async function setup(project: TestProject) {
  if (project.vite.config.mode !== 'howl-full') return;
  const inputs = snapshot(REPO_ROOT);
  const results = await prepareChecks(runCheck, (name, result, elapsedMs) => {
    process.stdout.write(
      `[meta] ${name} 退出码 ${result.code}，用时 ${elapsedMs}ms\n${result.stdout}`,
    );
    process.stderr.write(result.stderr);
  });
  const dist = snapshot(REPO_ROOT, true);
  console.log('[meta] dist sha256', dist);
  project.provide('howlChecks', results);
  return () => {
    if (snapshot(REPO_ROOT) !== inputs || snapshot(REPO_ROOT, true) !== dist) {
      throw new Error('检查期间源码或构建产物有变更，请在同一版本重跑');
    }
    if (process.env.HOWL_REPORT_BUILD_DIGEST === '1') {
      writeFileSync(buildDigestPath(REPO_ROOT), dist, { flag: 'wx' });
    }
  };
}
