import { inject } from 'vitest';

import { runCheck, type Check, type CheckResults } from './full-checks';
import type { RunResult } from './run';

declare module 'vitest' {
  interface ProvidedContext {
    howlChecks?: CheckResults;
  }
}

/** 只复用当前 Vitest 项目在全套模式提供的真实结果。单独运行文件时现场执行。 */
export async function check(
  name: Check,
  standalone?: () => Promise<RunResult>,
): Promise<RunResult> {
  const results = inject('howlChecks');
  if (results) return results[name];
  return standalone ? standalone() : runCheck(name);
}
