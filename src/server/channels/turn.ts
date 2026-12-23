/**
 * 真人回合的「可操作」门闸（CR-020 / RUL-23）。
 *
 * 服务端不把「轮到你了」当成「你现在就能操作」：客户端在语音播完、阻塞结果弹窗关闭、
 * 输入区真的可操作时，才上报 ready。等待期间可以报 blocked 当心跳；连续 15 秒没有
 * 心跳按失联放行，保证页面关掉也不会把整局永远挂住。
 */
export class TurnGate {
  private readonly timeoutMs: number;
  /** 完全没收到过客户端上报时的初始等待：给刚加载的页面留一轮轮询时间，之后放行。 */
  private readonly initialTimeoutMs: number;
  private readonly pollMs: number;
  private readonly now: () => number;

  /** 每个 key 最近一次上报时间（blocked 也是心跳）。不是对局存储，只是本回合门闸。 */
  private readonly seenAt: { key: string; at: number }[] = [];
  /** 已经报过 ready 的 key；下个 key 的上报不能把前一个 ready 抹掉。 */
  private readonly readyKeys: string[] = [];
  private started: { key: string; at: number; pausedAt: number | null } | null = null;
  private heartbeatAt = 0;

  constructor(
    options: {
      timeoutMs?: number;
      initialTimeoutMs?: number;
      pollMs?: number;
      now?: () => number;
    } = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.initialTimeoutMs = options.initialTimeoutMs ?? 1_000;
    this.pollMs = options.pollMs ?? 100;
    this.now = options.now ?? Date.now;
  }

  /** 客户端上报当前回合是否可操作。ready 后可重复上报；blocked 兼作心跳。 */
  report(key: string, status: 'ready' | 'blocked'): void {
    this.heartbeatAt = this.now();
    if (this.started?.key === key) {
      if (status === 'blocked') {
        this.started.pausedAt ??= this.now();
      } else if (this.started.pausedAt !== null) {
        this.started.at += this.now() - this.started.pausedAt;
        this.started.pausedAt = null;
      }
      return;
    }
    const seen = this.seenAt.find((entry) => entry.key === key);
    if (seen === undefined) this.seenAt.push({ key, at: this.now() });
    else seen.at = this.now();
    const index = this.readyKeys.indexOf(key);
    if (status === 'ready') {
      if (index === -1) this.readyKeys.push(key);
    } else if (index !== -1) this.readyKeys.splice(index, 1);
  }

  /**
   * 等到客户端说「能操作」，返回本轮倒计时的起点。
   * 已放过行的 key 再调用返回同一个起点，刷新不会把时间重置。
   */
  async waitForReady(key: string): Promise<number>;
  async waitForReady(key: string, stillCurrent: () => Promise<boolean>): Promise<number | null>;
  async waitForReady(key: string, stillCurrent?: () => Promise<boolean>): Promise<number | null> {
    const waitStartedAt = this.now();
    for (;;) {
      // 在写入起点和消费 ready 之前核实。旧回合退出后不能再唤醒并覆盖新计时。
      if (stillCurrent && !(await stillCurrent())) return null;
      if (this.started?.key === key) return this.started.at;
      const now = this.now();
      if (this.readyKeys.includes(key)) {
        this.started = { key, at: now, pausedAt: null };
        this.heartbeatAt = now;
        this.readyKeys.splice(this.readyKeys.indexOf(key), 1);
        return now;
      }
      const report = this.seenAt.find((entry) => entry.key === key);
      const seenAt = report?.at ?? waitStartedAt;
      const waitLimit = report === undefined ? this.initialTimeoutMs : this.timeoutMs;
      if (now - seenAt >= waitLimit) {
        this.started = { key, at: now, pausedAt: null };
        this.heartbeatAt = now;
        const index = this.readyKeys.indexOf(key);
        if (index !== -1) this.readyKeys.splice(index, 1);
        return now;
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
    }
  }

  /** 当前 key 的正式起点；尚未 ready 时是 null（路由据此返回整轮时长，不预扣时间）。 */
  startedAtFor(key: string, now = this.now()): number | null {
    if (this.started?.key !== key) return null;
    this.unfreezeAfterLostHeartbeat(now);
    // pausedAt 非空时把起点向后推「暂停了多久」，于是 now - 起点保持冻结。
    return this.started.pausedAt === null
      ? this.started.at
      : this.started.at + (now - this.started.pausedAt);
  }

  isBlocked(key: string): boolean {
    if (this.started?.key !== key) return false;
    this.unfreezeAfterLostHeartbeat(this.now());
    return this.started.pausedAt !== null;
  }

  private unfreezeAfterLostHeartbeat(now: number): void {
    if (this.started?.pausedAt === null || this.started === null) return;
    if (now - this.heartbeatAt < this.timeoutMs) return;
    // 暂停期间 blocked 心跳断了：按失联放行，把已经暂停的这段时间记入起点。
    this.started.at += now - this.started.pausedAt;
    this.started.pausedAt = null;
  }
}

/**
 * 门闸 key：同一局、同一天、同一阶段的同一席位。
 *
 * 不能用 `state.seq`：玩家当狼时「选目标但未确认」是合法非终结动作，会改 seq；
 * 同一次等待却仍在继续，key 变了就会把显示计时重置回满格。用 day + phase + seat
 * 就既不会在选目标时变，也不会跨天/跨阶段撞车。
 */
export function turnKey(phase: string, day: number, seat: number): string {
  return `${phase}|${day}|${seat}`;
}
