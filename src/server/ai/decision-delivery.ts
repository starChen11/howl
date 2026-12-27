import type { Action } from '@shared/actions';
import type { GameState } from '@shared/domain';
import type { EventEnvelope, GameEventMap } from '@shared/events';
import type { AgentDecision } from '../orchestrator';
import { SeatDecisions, type DecisionWindow } from './decision-window';

type Choose = (
  window: DecisionWindow,
  selections: SeatDecisions,
  feedback?: string,
) => Promise<AgentDecision>;

export interface WolfReply {
  seat: number;
  decision: AgentDecision;
  deadlineAt: number;
  final: boolean;
  seq: number;
}

/** 只在模型路径建立。一次决定跨越请求、可能的引擎拒绝和最终写入。 */
export class DecisionDelivery {
  private readonly selections = new SeatDecisions();
  private result?: AgentDecision;
  private pending: Promise<AgentDecision> | undefined;
  private rejection?: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private expiredDeadline: number | undefined;
  private mappingRejected = false;
  private closed = false;

  constructor(
    private readonly seat: number,
    private readonly window: DecisionWindow,
  ) {}

  private expire() {
    // 定时器和重进都可能读到同一次到期，第二次读取不能再清空拒绝标记。
    if (this.closed && this.result?.timedOut) return this.result;
    // 只留已经用过预算的标记，防止配置变长或重进 /play 后重新请求。
    this.expiredDeadline ??= this.deadlineAt();
    const rejected = this.mappingRejected;
    this.close();
    this.result = {
      action: undefined,
      timedOut: true,
      ...(rejected ? { mappingRejected: true } : {}),
    };
    return this.result;
  }

  async resolve(choose: Choose): Promise<AgentDecision> {
    if (this.closed || Date.now() >= this.deadlineAt()) return this.expire();
    if (this.result) return this.result;
    if (this.pending) return this.pending;
    this.pending = this.select(choose);
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  deadlineAt() {
    return this.selections.deadlineFor(this.seat) ?? this.expiredDeadline ?? this.window.deadlineAt;
  }

  private async select(choose: Choose) {
    const result = await choose(this.window, this.selections, this.rejection);
    if (result.mappingRejected === true) this.mappingRejected = true;
    const remaining = this.deadlineAt() - Date.now();
    if (this.closed || remaining <= 0) return this.expire();
    this.result = result;
    this.timer = setTimeout(() => this.expire(), remaining);
    this.timer.unref?.();
    return result;
  }

  reject(feedback: string) {
    clearTimeout(this.timer);
    if (this.rejection !== undefined) {
      this.result = {
        action: undefined,
        degraded: true,
        ...(this.mappingRejected ? { mappingRejected: true } : {}),
      };
      return;
    }
    this.rejection = feedback;
    delete this.result;
  }

  close() {
    clearTimeout(this.timer);
    this.closed = true;
    this.mappingRejected = false;
    this.selections.cancel(this.seat);
    delete this.rejection;
    delete this.result;
  }
}

/** 同一批暗投按席写入。进度版跟随已经落盘的动作，模型请求仍用原始投影版。 */
export class DecisionBatch {
  private readonly seats: Partial<Record<number, DecisionDelivery>> = {};
  private reply?: WolfReply;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private version: number,
    private readonly phase: string,
    private readonly day: number,
  ) {}

  matches(version: number, phase: string, day: number) {
    return version === this.version && phase === this.phase && day === this.day;
  }

  forSeat(seat: number, window: DecisionWindow) {
    return (this.seats[seat] ??= new DecisionDelivery(seat, window));
  }

  /** 狼聊串行提交。只保留通过同文、额度及准备条件核对后正要提交的那一条。 */
  queueReply(reply: WolfReply, now: number) {
    clearTimeout(this.timer);
    this.reply = reply;
    this.timer = setTimeout(() => this.expireReply(), Math.max(0, reply.deadlineAt - now));
    this.timer.unref?.();
  }

  pendingReply(version: number, day: number, now: () => number) {
    if (!this.matches(version, 'NIGHT_WOLF_CHAT', day) || !this.reply) return;
    if (now() >= this.reply.deadlineAt) this.expireReply();
    return this.reply;
  }

  /** 立即丢弃过期正文和理由，只留同一版本恢复时需要结算的超时。 */
  private expireReply() {
    const saved = this.reply;
    if (!saved || saved.decision.timedOut) return;
    clearTimeout(this.timer);
    this.reply = {
      ...saved,
      decision: {
        action: undefined,
        timedOut: true,
        ...(saved.decision.mappingRejected ? { mappingRejected: true } : {}),
      },
    };
  }

  advance(
    version: number,
    next: number,
    events: EventEnvelope[],
    action?: Action,
    state?: GameState,
  ) {
    // 狼聊中任何新消息都可能改变刀口，不能像同批暗投一样携带到新版本。
    if (this.phase === 'NIGHT_WOLF_CHAT' || version !== this.version) return false;
    if (state && (state.phase !== this.phase || state.day !== this.day)) return false;
    if (!action && events.some((e) => e.type !== 'AI_THOUGHT' && e.type !== 'DEGRADED'))
      return false;
    this.version = next;
    if (action && 'seat' in action) {
      const seat = action.seat;
      const delivery = this.seats[seat];
      const refusal = events.find((e) => e.type === 'REJECTED');
      if (delivery && refusal) {
        const { code, message } = refusal.payload as GameEventMap['REJECTED'];
        delivery.reject(`${code}：${message}`);
      } else {
        delivery?.close();
        delete this.seats[seat];
      }
    }
    return Object.keys(this.seats).length > 0;
  }

  close() {
    clearTimeout(this.timer);
    delete this.reply;
    for (const entry of Object.values(this.seats)) entry?.close();
  }
}
