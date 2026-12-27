import { loadPhaseTimers, timeoutForPhase, type PhaseTimers } from '../config/phase-timers';
import { HARD_TIMEOUT_MS } from '../llm/degrade';
import type { AgentDecision, OrchestratorDeps } from '../orchestrator';
import { phaseTimer } from '../project/timer';
import { SESSION_TTL_MS, type GameRecord } from '../store/game-registry';
import type { DecisionDelivery } from './decision-delivery';
import type { DecisionWindow } from './decision-window';
import { cancelledDecision } from './failure-reason';

/** 和倒计时共用起点（包括每位发言人的过麦时刻），结算用毫秒，不取整到秒。 */
export function phaseStartedAt(
  record: GameRecord,
  phase: string,
  timers: PhaseTimers,
  now: number,
): number {
  const startedAt = phaseTimer(record, phase, timers, now)?.startedAt;
  // 旧导入记录及脚本可能使用相对时间（如 ts: 1），甚至早于建局整段会话寿命。
  // 只有这种时钟不一致的记录或缺少起点时才回退。正常过期的阶段不会重开。
  if (startedAt === undefined || startedAt < record.createdAt - SESSION_TTL_MS) return now;
  return Math.min(startedAt, now);
}

export function phaseDeadlineAt(deps: OrchestratorDeps, record: GameRecord, phase: string): number {
  const timers = deps.phaseTimers ?? loadPhaseTimers();
  const duration =
    phase === 'NIGHT_WOLVES' || phase === 'NIGHT_WOLF_RUNOFF'
      ? (deps.wolfVoteMs ?? timers.wolfVoteMs)
      : timeoutForPhase(phase, timers);
  if (duration === null) return Number.POSITIVE_INFINITY;
  return phaseStartedAt(record, phase, timers, (deps.now ?? Date.now)()) + duration;
}

export function openDecisionWindow(
  deps: OrchestratorDeps,
  seq: number,
  phaseEnd: number,
): DecisionWindow {
  const startedAt = (deps.now ?? Date.now)();
  const hardLimit = Math.min(deps.hardTimeoutMs ?? HARD_TIMEOUT_MS, HARD_TIMEOUT_MS);
  return {
    seq,
    startedAt,
    deadlineAt: Math.min(phaseEnd, startedAt + hardLimit),
    phaseDeadlineAt: phaseEnd,
  };
}

/** 到点既要让编排器能立即结算，也要通知还在执行的请求停止。 */
export async function decideInWindow(
  deps: OrchestratorDeps,
  decisionWindow: DecisionWindow,
  input: Parameters<OrchestratorDeps['decide']>[0],
  record?: GameRecord,
): Promise<AgentDecision> {
  const now = deps.now ?? Date.now;
  const started = now();
  const remaining = decisionWindow.deadlineAt - started;
  // 只有结果已确定且还未提交代发时才能复用。过期的有效动作仍按原时限作废。
  if (record && !input.wolfChat) {
    const prior = deps.registry.decisionProgress(
      record.gameId,
      record.events.at(-1)?.seq ?? 0,
      input.phase,
      input.ctx.day,
      input.seat,
    );
    if (prior?.terminal) return prior.terminal;
  }
  // 构建投影也可能用完最后的余量。狼聊未开始的决定无需向队友报告故障。
  if (remaining <= 0) {
    return input.wolfChat
      ? { action: undefined }
      : {
          action: undefined,
          timedOut: true,
          budgetExpiredAt: started,
          deadlineAt: decisionWindow.deadlineAt,
        };
  }

  const controller = new AbortController();
  const { signal } = controller;
  let mappingRejected = false;
  const wasRejected = (extra = false) =>
    mappingRejected || extra || input.wolfChat?.mappingRejected === true;
  const expire = (
    at = now(),
    cutoff = decisionWindow.deadlineAt,
    rejected = false,
  ): AgentDecision => {
    controller.abort(new DOMException('决策已到截止时间', 'TimeoutError'));
    return {
      action: undefined,
      timedOut: true,
      budgetExpiredAt: at,
      deadlineAt: cutoff,
      ...(wasRejected(rejected) ? { mappingRejected: true } : {}),
    };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<AgentDecision>((resolve) => {
    timer = setTimeout(() => resolve(expire()), remaining);
  });
  try {
    let delivery: DecisionDelivery | undefined;
    const work = deps.decide({
      ...input,
      decisionWindow,
      signal,
      onMappingRejected() {
        mappingRejected = true;
        input.onMappingRejected?.();
      },
      ...(record === undefined
        ? {}
        : {
            delivery: () => {
              delivery = deps.registry
                .pendingBatch(
                  record.gameId,
                  record.events.at(-1)?.seq ?? 0,
                  input.phase,
                  input.ctx.day,
                )
                .forSeat(input.seat, decisionWindow);
              return delivery;
            },
          }),
      ...(input.onSpeechRetry === undefined
        ? {}
        : {
            onSpeechRetry() {
              if (
                !signal.aborted &&
                now() < Math.min(decisionWindow.deadlineAt, delivery?.deadlineAt() ?? Infinity)
              )
                input.onSpeechRetry?.();
            },
          }),
      ...(input.onSpeechDelta === undefined
        ? {}
        : {
            onSpeechDelta(text: string) {
              const deltaCutoff = Math.min(
                decisionWindow.deadlineAt,
                delivery?.deadlineAt() ?? Number.POSITIVE_INFINITY,
              );
              if (!signal.aborted && now() < deltaCutoff) input.onSpeechDelta?.(text);
            },
          }),
    });
    const result = await Promise.race([work, timeout]);
    const cutoff = Math.min(
      decisionWindow.deadlineAt,
      result.deadlineAt ?? Number.POSITIVE_INFINITY,
      delivery?.deadlineAt() ?? Number.POSITIVE_INFINITY,
    );
    const finishedAt = now();
    // 同步解析等工作可能阻塞定时器。即使回包先跑到微任务队列，也按绝对截止点判定。
    if (finishedAt >= cutoff) return expire(finishedAt, cutoff, result.mappingRejected === true);
    // 取消不采纳在途结果或理由。到期引起的中断已在上面按时限处理。
    if (result.cancelled) return cancelledDecision(wasRejected(result.mappingRejected === true));
    return result.action !== undefined &&
      !result.degraded &&
      !result.timedOut &&
      Number.isFinite(cutoff)
      ? { ...result, deadlineAt: cutoff }
      : result;
  } catch (error) {
    const at = now();
    if (signal.aborted || at >= decisionWindow.deadlineAt) return expire(at);
    if (error instanceof Error && error.name === 'AbortError') {
      return cancelledDecision(wasRejected());
    }
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
