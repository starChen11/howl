import type { SeatId } from '@shared/domain';

/**
 * 决策轮次去重（RFC-006 §2.3 / AC-6）。
 *
 * 键是 `(gameId, seq, seat)`——**不是** `action.type`：重试后模型可能把 `vote` 改成
 * `abstain`，动作类型不同但仍是同一轮、同一个席位。EC 只允许一个 action。
 *
 * 为什么放在客户端这一层：完整的编排属于 RFC-011，但「重试不能变出两个 action」是
 * 本 RFC 的验收标准，必须在这里有一道最小接缝。
 */
export interface DecisionKey {
  gameId: string;
  seq: number;
  seat: SeatId;
}

function keyOf(input: DecisionKey): string {
  return `${input.gameId}:${input.seq}:${input.seat}`;
}

export class DecisionLog {
  private readonly seen = new Set<string>();

  /** 预占键直到真正发送。SDK 准备期间取消或到期，不占用后续合法调用的机会。 */
  async run<T>(
    input: DecisionKey,
    invoke: (onSend: () => void) => Promise<T>,
  ): Promise<T | { duplicate: true }> {
    if (!this.claim(input)) return { duplicate: true };
    let sent = false;
    try {
      return await invoke(() => {
        sent = true;
      });
    } finally {
      if (!sent) this.seen.delete(keyOf(input));
    }
  }

  /** 首次调用在任何异步操作前同步占位，进行中和已完成的重复请求均返回 false。 */
  claim(input: DecisionKey): boolean {
    const key = keyOf(input);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  has(input: DecisionKey): boolean {
    return this.seen.has(keyOf(input));
  }
}
