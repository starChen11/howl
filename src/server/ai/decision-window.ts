import { HARD_TIMEOUT_MS } from '../llm/degrade';

/** 从首次决策起算。重试和引擎拒绝后的改选共用同一段剩余时间。 */
export interface DecisionWindow {
  readonly seq: number;
  readonly startedAt: number;
  readonly deadlineAt: number;
  /** 阶段原截止点。单次调用的上限只约束 deadlineAt。 */
  readonly phaseDeadlineAt?: number;
}

interface Selection {
  seq: number;
  deadlineAt: number;
  controller: AbortController;
  count: number;
  canReselect: boolean;
}

/** 每局每席只留最后一轮。只有引擎拒绝已提交的动作，才可再次进入同一轮。 */
export class SeatDecisions {
  private readonly latest: Partial<Record<number, Selection>> = {};

  deadlineFor(seat: number): number | undefined {
    return this.latest[seat]?.deadlineAt;
  }

  cancel(seat: number) {
    this.latest[seat]?.controller.abort();
    delete this.latest[seat];
  }

  begin(seat: number, window: DecisionWindow, timeoutMs: number, engineRetry: boolean) {
    const previous = this.latest[seat];
    if (engineRetry) {
      if (!previous?.canReselect || previous.seq !== window.seq) return;
      previous.canReselect = false;
      return previous;
    }
    if (previous && window.seq <= previous.seq) return;
    const current: Selection = {
      seq: window.seq,
      deadlineAt: Math.min(
        window.deadlineAt,
        window.startedAt + Math.min(timeoutMs, HARD_TIMEOUT_MS),
      ),
      count: 0,
      controller: new AbortController(),
      canReselect: false,
    };
    this.latest[seat] = current;
    previous?.controller.abort();
    return current;
  }
}
