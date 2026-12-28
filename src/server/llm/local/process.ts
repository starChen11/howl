import {
  spawn,
  execFile,
  execFileSync,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, isAbsolute, delimiter } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { LocalProvider } from '@shared/local-ai';

const win = process.platform === 'win32';
export function executable(provider: LocalProvider): string {
  const name = provider + (win ? '.exe' : '');
  const candidates = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((p) => isAbsolute(p))
    .map((p) => join(p, name));
  if (win && provider === 'agy' && process.env.LOCALAPPDATA)
    candidates.unshift(join(process.env.LOCALAPPDATA, 'agy', 'bin', name));
  if (win && provider === 'codex')
    candidates.sort(
      (a, b) => Number(b.includes('OpenAI.Codex_')) - Number(a.includes('OpenAI.Codex_')),
    );
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error('未找到官方客户端');
  return file;
}
function environment(provider: LocalProvider) {
  // 子进程只继承系统环境，不能继承 Howl 的密钥或开发会话。
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(SystemRoot|WINDIR|Path|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|TEMP|TMP|ProgramData|ProgramFiles|ComSpec|PATHEXT|LANG|USERName|USERDOMAIN|ALLUSERSPROFILE|HTTPS_PROXY|HTTP_PROXY|NO_PROXY|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(
        k,
      ),
    ),
  );
  if (provider === 'codex') {
    const official = join(homedir(), '.codex-official');
    if (process.env.CODEX_HOME || existsSync(official))
      env.CODEX_HOME = process.env.CODEX_HOME || official;
  }
  return env;
}

export async function inspectAgy(args: string[]) {
  const { stdout, stderr } = await promisify(execFile)(executable('agy'), args, {
    timeout: 15_000,
    windowsHide: true,
    cwd: tmpdir(),
    env: environment('agy'),
  });
  return stdout + '\n' + stderr;
}
const children = new Set<ChildProcessWithoutNullStreams>();
function force(child: ChildProcessWithoutNullStreams) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (win) {
    try {
      execFileSync(
        join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        { stdio: 'ignore', timeout: 3000, windowsHide: true },
      );
      return;
    } catch {
      /* Process may already have exited. */
    }
  }
  child.kill('SIGKILL');
}
process.once('exit', () => {
  for (const p of children) force(p);
});

// Only the JSON protocol goes to the adapter. Never forward raw stderr or account details.
export type Packet = Record<string, unknown>;
export class AgentProcess {
  private closed = false;
  private done: Promise<void>;
  private closing?: Promise<void>;
  onMessage: (p: Packet) => void = () => {};
  onExit: () => void = () => {};
  private constructor(
    readonly cwd: string,
    private child: ChildProcessWithoutNullStreams,
  ) {
    children.add(child);
    this.done = new Promise((resolve) => {
      const finish = () => {
        if (this.closed) return;
        this.closed = true;
        children.delete(child);
        this.onExit();
        void rmdir(cwd)
          .catch(() => {})
          .then(resolve);
      };
      child.once('close', finish);
      child.once('error', finish);
      child.stdin.on('error', () => this.close());
      child.stderr.resume();
      createInterface({ input: child.stdout }).on('line', (line) => {
        let data: unknown;
        try {
          data = JSON.parse(line);
        } catch {
          return;
        }
        if (data && typeof data === 'object') this.onMessage(data as Packet);
      });
    });
  }
  static async open(provider: LocalProvider, args: string[]) {
    const file = executable(provider);
    const cwd = await mkdtemp(join(tmpdir(), 'howl-seat-'));
    try {
      return new AgentProcess(
        cwd,
        spawn(file, args, { cwd, windowsHide: true, shell: false, env: environment(provider) }),
      );
    } catch {
      await rmdir(cwd).catch(() => {});
      throw new Error('客户端启动失败');
    }
  }
  get stopped() {
    return this.closed || !!this.closing;
  }
  send(packet: Packet) {
    if (this.stopped || this.child.stdin.destroyed) throw new Error('会话已关闭');
    this.child.stdin.write(JSON.stringify(packet) + '\n');
  }
  close() {
    return (this.closing ??= this.stop());
  }
  private async stop() {
    this.child.stdin.end();
    await Promise.race([this.done, sleep(1500, undefined, { ref: false })]);
    if (!this.closed) force(this.child);
    await this.done;
  }
}
