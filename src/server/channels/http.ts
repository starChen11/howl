import type { InputChannel, InputPrompt, PlayerInput } from '@shared/channels';

import { normalizeInput, SPEECH_TIMEOUT_MS } from '../speech';

/**
 * HTTP 输入通道（RFC-011 §2.3 / §4）。
 *
 * 把「等玩家发言」变成一个**挂起的 Promise**：`POST /actions` 到达时兑现；
 * 超时由服务端计时器触发（AC-13：刷新页面不会重置计时，因为起点在服务端）。
 *
 * 单调时钟：用注入的 `now`（默认 `performance.now` 级别的单调源），不用
 * `setInterval` 累加——后台标签页会把累加的时间拖慢。
 */

export interface HttpInputChannelOptions {
  /** 单调时钟；测试注入。 */
  now?: () => number;
  timeoutMs?: number;
}

interface Pending {
  resolve: (input: PlayerInput) => void;
  promptKind: InputPrompt['kind'];
}

export class HttpInputChannel implements InputChannel {
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private pending: Pending | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private remainingMs = 0;
  private armedAt = 0;
  private paused = false;
  private suspended = false;
  setSuspended(frozen: boolean): void {
    if (frozen === this.suspended) return;
    if (frozen && !this.paused && this.pending) {
      this.remainingMs = Math.max(0, this.remainingMs - (this.now() - this.armedAt));
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.suspended = frozen;
    if (!frozen) this.armTimer();
  }
  cancel(): void {
    const pending = this.pending;
    this.close();
    pending?.resolve({ kind: 'timeout', text: '' });
  }
  /** 当前这一轮的草稿（客户端每敲几个字同步一次）。 */
  private draft = '';

  constructor(options: HttpInputChannelOptions = {}) {
    this.now = options.now ?? (() => performance.now());
    this.timeoutMs = options.timeoutMs ?? SPEECH_TIMEOUT_MS;
  }

  /** 服务端当前这一轮已经过了多少毫秒（刷新后仍准确）。 */
  elapsed(startedAt: number): number {
    return this.now() - startedAt;
  }

  read(prompt: InputPrompt): Promise<PlayerInput> {
    this.close();
    this.draft = '';
    this.remainingMs = prompt.timeoutMs;
    this.paused = false;

    return new Promise<PlayerInput>((resolve) => {
      this.pending = { resolve, promptKind: prompt.kind };
      this.armTimer();
    });
  }

  private armTimer(): void {
    if (this.pending === undefined || this.paused || this.suspended) return;
    this.armedAt = this.now();
    this.timer = setTimeout(() => this.expire(), this.remainingMs);
  }

  private expire(): void {
    const pending = this.pending;
    if (pending === undefined) return;
    this.pending = undefined;
    this.timer = undefined;
    // 超时：交出**已输入的内容**（AC-6）。草稿由 `setDraft` 同步上来；
    // 没同步过就是空 → 弃权。
    const text = this.draft;
    this.draft = '';
    // 行动类轮询（狼队聊天室每 200ms 读一次）不能用“空超时=skip”，
    // 否则玩家会被轮询本身自动当成点了准备。
    pending.resolve(
      pending.promptKind === 'action' && text.trim() === ''
        ? { kind: 'timeout', text: '' }
        : normalizeInput({ text, timedOut: true }),
    );
  }

  /** 阻塞弹窗/语音出现时冻结这一轮计时；已输入的草稿保留。 */
  pause(): void {
    if (this.pending === undefined || this.paused) return;
    if (!this.suspended)
      this.remainingMs = Math.max(0, this.remainingMs - (this.now() - this.armedAt));
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.paused = true;
  }

  /** 阻塞结束后继续用剩下的时间，不把等待时间扣回玩家。 */
  resume(): void {
    if (this.pending === undefined || !this.paused) return;
    this.paused = false;
    this.armTimer();
  }

  /** 客户端同步草稿；超时与 `submit` 都用它。 */
  setDraft(text: string): void {
    this.draft = text;
  }

  /** `POST /actions` 到达时兑现。返回是否有人真的在等。 */
  submit(text: string): boolean {
    const pending = this.pending;
    if (pending === undefined) return false;

    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.draft = '';
    pending.resolve(normalizeInput({ text, timedOut: false }));
    return true;
  }

  close(): void {
    const pending = this.pending;
    if (pending === undefined) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.draft = '';
  }
}
