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
  async waitForPlayback(stillCurrent?: () => Promise<boolean>): Promise<boolean> {
    if (!this.enabled || !this.playing) return false;
    while (this.playing) {
      // 已自曝或已投票只结束本次等待，其他回合仍应等同一段播报。
      if (stillCurrent && !(await stillCurrent())) break;
      if (!this.playing) break;
      if (Date.now() - this.lastSeen > 15_000) {
        this.playing = false;
        this.wake();
        break;
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.listeners.delete(done);
          resolve();
        };
        const timer = setTimeout(done, 250);
        this.listeners.add(done);
      });
    }
    return true;
  }

  private wake(): void {
    for (const listener of [...this.listeners]) listener();
    this.listeners.clear();
  }
}
