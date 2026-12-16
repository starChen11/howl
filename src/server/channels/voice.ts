/**
 * 真人回合前的语音门闸（RFC-025）。
 *
 * AI 阶段照常推进；只有把操作权交给真人时才等待浏览器播报完成。
 * 播放期间客户端每 5 秒发心跳；15 秒没有心跳按失联处理并自动放行。
 */
export class VoiceGate {
  private enabled = false;
  private playing = false;
  private lastSeen = 0;
  private lastSeq = 0;
  private listeners = new Set<() => void>();

  status(status: 'playing' | 'played' | 'off', seq = 0): void {
    this.enabled = status !== 'off';
    this.lastSeq = Math.max(this.lastSeq, seq);
    this.playing = status === 'playing';
    this.lastSeen = Date.now();
    if (!this.playing) this.wake();
  }

  /** 返回是否真的等待过；调用方据此决定是否重置玩家计时。 */
  async waitForPlayback(): Promise<boolean> {
    if (!this.enabled || !this.playing) return false;
    // 不能在这里重置 lastSeen：那会把“已经失联多久”清零，15 秒超时永远不触发。
    if (Date.now() - this.lastSeen > 15_000) {
      this.playing = false;
      return true;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearInterval(timer);
        this.listeners.delete(done);
        resolve();
      };
      this.listeners.add(done);
      const timer = setInterval(() => {
        if (!this.playing || Date.now() - this.lastSeen > 15_000) {
          this.playing = false;
          this.wake();
          done();
        }
      }, 250);
    });
    return true;
  }

  private wake(): void {
    for (const listener of [...this.listeners]) listener();
    this.listeners.clear();
  }
}
