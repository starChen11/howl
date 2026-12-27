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
  private engineRejected = false;
  private reselected = false;

  constructor(
    private readonly seat: number,
    private readonly window: DecisionWindow,
  ) {}

  /** 已经确认的终态不再计时。只保留结果与标记，过期的有效回答照常丢弃。 */
  private terminalResult(): AgentDecision | undefined {
    const result = this.result;
    if (result?.cancelled && !result.timedOut) {
      return {
        action: undefined,
        cancelled: true,
        ...(this.mappingRejected || result.mappingRejected ? { mappingRejected: true } : {}),
      };
    }
    if (!result?.degraded || result.timedOut || result.cancelled || result.action !== undefined)
      return;
    return {
      action: undefined,
      degraded: true,
      ...(result.failureReason ? { failureReason: result.failureReason } : {}),
      ...(this.mappingRejected || result.mappingRejected ? { mappingRejected: true } : {}),
    };
  }

  progress() {
    return {
      seq: this.window.seq,
      engineRejected: this.engineRejected,
      reselected: this.reselected,
      mappingRejected: this.mappingRejected || this.result?.mappingRejected === true,
      terminal: this.terminalResult(),
    };
  }

  private expire() {
    // 定时器和重进都可能读到同一次到期，第二次读取不能再清空拒绝标记。
    if (this.closed && this.result) return this.result;
    const terminal = this.terminalResult();
    // 只留已经用过预算的标记，防止配置变长或重进 /play 后重新请求。
    this.expiredDeadline ??= this.deadlineAt();
    const rejected = this.mappingRejected;
    this.close();
    this.result = terminal ?? {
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
    if (this.rejection !== undefined) this.reselected = true;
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
    this.engineRejected = true;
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
  private postedFinal?: { seat: number; degradedSeq?: number };
  private pendingSettlement?: {
    unsettled: true;
    seat: number;
    seq: number;
    final: boolean;
    decision: AgentDecision;
  };
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private version: number,
    private readonly phase: string,
    private readonly day: number,
  ) {}

  matches(version: number, phase: string, day: number) {
    return version === this.version && phase === this.phase && day === this.day;
  }

  progressFor(seat: number) {
    return this.seats[seat]?.progress();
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

  /** 写故障或取消后的默认准备前只保存原请求和结果，不留正文或推理。 */
  queueWolfSettlement(seat: number, seq: number, final: boolean, decision?: AgentDecision) {
    clearTimeout(this.timer);
    delete this.reply;
    delete this.postedFinal;
    this.pendingSettlement = {
      unsettled: true,
      seat,
      seq,
      final,
      decision: {
        action: undefined,
        ...(decision?.cancelled ? { cancelled: true } : { degraded: true }),
        ...(decision?.timedOut ? { timedOut: true } : {}),
        ...(decision?.mappingRejected ? { mappingRejected: true } : {}),
        ...(decision?.failureReason ? { failureReason: decision.failureReason } : {}),
      },
    };
  }
  queueDefaultReady(seat: number, degradedSeq: number) {
    if (this.phase === 'NIGHT_WOLF_CHAT' && this.version === degradedSeq)
      this.postedFinal = { seat, degradedSeq };
  }

  readyFault(seat: number) {
    if (this.postedFinal?.seat === seat) return this.postedFinal.degradedSeq;
  }

  pendingReply(version: number, day: number, now: () => number) {
    if (!this.matches(version, 'NIGHT_WOLF_CHAT', day)) return;
    if (this.pendingSettlement) return this.pendingSettlement;
    if (this.postedFinal !== undefined)
      return { posted: true, final: true, seat: this.postedFinal.seat } as const;
    if (!this.reply) return;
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
    if (version !== this.version) return false;
    if (this.phase === 'NIGHT_WOLF_CHAT') {
      if (state && (state.phase !== this.phase || state.day !== this.day)) return false;
      const seat = this.pendingSettlement?.seat ?? this.postedFinal?.seat ?? this.reply?.seat;
      // 别人按准备只推进了版本。不能让等待中的请求丢失，或把它当作新意见再问一遍。
      if (
        seat !== undefined &&
        ((action?.type === 'WOLF_READY' && action.seat !== seat) ||
          events.every((e) => e.type === 'REJECTED')) &&
        events.every((e) => e.type === 'WOLF_READY_MARKED' || e.type === 'REJECTED')
      ) {
        this.version = next;
        return true;
      }
      const newMessage =
        action?.type === 'WOLF_CHAT' &&
        action.seat !== seat &&
        events.some((event) => event.type === 'WOLF_CHAT_POSTED');
      const saved = this.reply;
      // 新发言使旧意见失效，已到期的请求仍欠一次结算。只看服务端时钟，
      // 已准备后的自愿补说过期时与连续运行一样直接丢弃。
      if (
        newMessage &&
        saved &&
        !state?.wolfReady?.some((id) => id === saved.seat) &&
        (saved.decision.timedOut || Date.now() >= saved.deadlineAt)
      ) {
        this.queueWolfSettlement(saved.seat, saved.seq, false, {
          action: undefined,
          timedOut: true,
          ...(saved.decision.mappingRejected ? { mappingRejected: true } : {}),
        });
      }
      if (this.pendingSettlement) {
        const pending = this.pendingSettlement;
        // 有了新消息，旧故障仍要结算，但不能直接替队友按准备。
        if (newMessage) {
          pending.final = false;
          this.version = next;
          return true;
        }
        const [event] = events;
        if (
          !pending.final ||
          pending.decision.cancelled ||
          action ||
          events.length !== 1 ||
          event?.type !== 'DEGRADED' ||
          (event.payload as GameEventMap['DEGRADED']).seat !== pending.seat
        )
          return false;
        this.postedFinal = { seat: pending.seat, degradedSeq: event.seq };
        delete this.pendingSettlement;
        this.version = next;
        return true;
      }
      // 本人最后一句已提交，只欠准备。只允许同一句的理由跟进，新的聊天让标记失效。
      if (
        this.reply?.final &&
        action?.type === 'WOLF_CHAT' &&
        action.seat === this.reply.seat &&
        events.some((event) => event.type === 'WOLF_CHAT_POSTED')
      ) {
        this.postedFinal = { seat: action.seat };
        clearTimeout(this.timer);
        delete this.reply;
      } else if (
        this.postedFinal === undefined ||
        action ||
        !events.every((e) => e.type === 'AI_THOUGHT')
      )
        return false;
      this.version = next;
      return true;
    }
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
    delete this.postedFinal;
    delete this.pendingSettlement;
    for (const entry of Object.values(this.seats)) entry?.close();
  }
}
