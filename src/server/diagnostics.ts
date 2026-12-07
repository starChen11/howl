import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 本地对局诊断日志（RFC-024 之后新增）。
 *
 * 每个 gameId 一个 JSONL 文件，记录：
 * - 每次动作（谁、什么动作、接受/拒绝、错误码）；
 * - 服务端写入的事件（含 payload，便于重建）；
 * - 每次 AI 调用实际看到的 prompt。
 *
 * **只在服务端本地落盘**：不通过网络发送，不进入对局投影；API key 不在这里。
 * 测试环境默认关闭，避免污染仓库；生产/开发默认开启。
 */
const DIR = join(process.cwd(), 'logs', 'games');
let ready = false;

function enabled(): boolean {
  if (process.env['HOWL_DIAGNOSTICS'] === '0') return false;
  if (process.env['HOWL_DIAGNOSTICS'] === '1') return true;
  return process.env.NODE_ENV !== 'test';
}

function ensureDir(): boolean {
  if (ready) return true;
  try {
    mkdirSync(DIR, { recursive: true });
    ready = true;
    return true;
  } catch {
    return false;
  }
}

export function logGame(gameId: string, kind: string, data: Record<string, unknown>): void {
  if (!enabled() || !ensureDir()) return;
  try {
    appendFileSync(
      join(DIR, `${gameId.replace(/[^a-zA-Z0-9_-]/g, '_')}.jsonl`),
      `${JSON.stringify({ ts: new Date().toISOString(), kind, ...data })}\n`,
      'utf8',
    );
  } catch {
    // 诊断日志不能影响对局；写失败就静默放弃。
  }
}
