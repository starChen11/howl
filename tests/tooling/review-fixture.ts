import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../meta/helpers/run';

const script = join(REPO_ROOT, 'scripts/review-context.mjs');
export function reviewFixture(root: () => string) {
  function put(path: string, value: string) {
    mkdirSync(join(root(), dirname(path)), { recursive: true });
    writeFileSync(join(root(), path), value);
  }

  function git(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=empty-hooks', ...args], {
      cwd: root(),
      encoding: 'utf8',
    }).trim();
  }

  function commit(files: Record<string, string>) {
    for (const [path, value] of Object.entries(files)) put(path, value);
    git('add', '--all');
    git(
      '-c',
      'user.name=Howl',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qm',
      'fixture',
    );
    return git('rev-parse', 'HEAD');
  }

  function invoke(...args: string[]) {
    return spawnSync(process.execPath, [script, ...args], { cwd: root(), encoding: 'utf8' });
  }

  return { git, put, commit, invoke };
}
