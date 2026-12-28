import { ABANDON_AFTER_MS, PAUSE_AFTER_MS } from '@shared/presence';

export class MatchPresence {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private seen = Date.now();
  private alarm: ReturnType<typeof setTimeout> | undefined;
  private pauses: { start: number; end?: number }[] = [];
  private paused: { work: Promise<void>; release: () => void } | undefined;

  constructor(
    private onPause: (frozen: boolean) => void,
    private onExpire: () => void,
  ) {
    this.schedule(PAUSE_AFTER_MS);
  }
  get suspended() {
    return this.paused !== undefined;
  }
  get expiresAt() {
    return this.seen + ABANDON_AFTER_MS;
  }
  private schedule(ms: number) {
    clearTimeout(this.alarm);
    this.alarm = setTimeout(() => this.check(), ms);
    this.alarm.unref?.();
  }
  // 休眠唤醒时计时器可能尚未执行。先按上一次心跳核实，过期对局不能被晚到的请求复活。
  check() {
    if (this.signal.aborted) return;
    const now = Date.now();
    if (now >= this.expiresAt) {
      this.stop();
      this.onExpire();
      return;
    }
    if (!this.paused && now >= this.seen + PAUSE_AFTER_MS) {
      this.pauses.push({ start: this.seen + PAUSE_AFTER_MS });
      let release!: () => void;
      const work = new Promise<void>((resolve) => {
        release = resolve;
      });
      this.paused = { work, release };
      this.onPause(true);
    }
    this.schedule((this.paused ? this.expiresAt : this.seen + PAUSE_AFTER_MS) - now);
  }
  beat() {
    this.check();
    if (this.signal.aborted) return false;
    this.seen = Date.now();
    if (this.paused) {
      const last = this.pauses.at(-1);
      if (last) last.end = this.seen;
      this.onPause(false);
      this.paused.release();
      this.paused = undefined;
    }
    this.schedule(PAUSE_AFTER_MS);
    return true;
  }
  // 事件仍然记录真实时间，倒计时只计算在线经过的部分。
  elapsedPause(since = 0, now = Date.now()) {
    return this.pauses.reduce(
      (sum, p) => sum + Math.max(0, Math.min(now, p.end ?? now) - Math.max(p.start, since)),
      0,
    );
  }
  now = () => Date.now() - this.elapsedPause();
  async wait() {
    this.check();
    while (this.paused && !this.signal.aborted) await this.paused.work;
    this.signal.throwIfAborted();
  }
  stop() {
    clearTimeout(this.alarm);
    this.controller.abort();
    this.paused?.release();
  }
}
