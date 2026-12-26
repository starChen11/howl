import type { GameState, SeatId } from '@shared/domain';
import type { EventEnvelope, Visibility } from '@shared/events';
import { effectiveVisibility, isVisibleTo } from '@shared/visibility';

import { UNSTABLE_AFTER, type DegradationState } from '../llm/degrade';
import { attemptReport, type DecisionAttemptReport, type CallMeta } from '../llm/meta';
import { callsOf } from '../llm/usage';

/**
 * 服务端决策结果账本（RFC-010 §2.4 / §2.6，CR-032 C1 / C2）。
 *
 * 只保存已脱敏的分类、序号、可见范围与耗时/用量引用：
 * - 不保存提示词、完整台词、原始响应、密钥或隐藏推理；
 * - 每次最终决策一条，重试/改选由同一次决策的调用明细（`usage`）区分；
 * - 连续降级按观察者可见的最终结果计算，私密失败不会改变无权者的计数。
 */

export type DecisionOutcomeStatus = 'adopted' | 'degraded' | 'cancelled' | 'unknown';

export type DecisionOutcomeFlag =
  'mapping-rejected' | 'engine-rejected' | 'reselect' | 'fallback' | 'cancelled' | 'unknown';

export interface DecisionOutcomeEntry {
  /** 决策产生前的 `state.seq`，与调用元数据、决策去重共用。 */
  decisionSeq: number;
  seat: number;
  day: number;
  phase: string;
  status: DecisionOutcomeStatus;
  /** 原动作/结果的权限范围；读取时仍按观察者与死亡时点复核。 */
  visibleTo: Visibility;
  /** 用于死亡时点复核的事件序号。 */
  anchorSeq: number;
  actionType?: string;
  eventSeq?: number;
  degradedSeq?: number;
  speechSeq?: number;
  /** 脱敏后的降级原因类别。 */
  reason?: string;
  selections?: number;
  flags?: DecisionOutcomeFlag[];
}

/** `GameRecord` 的结构子集，避免与服务端存储互相依赖。 */
export interface OutcomeCarrier {
  gameId: string;
  playerSeat: number;
  decisionOutcomes?: DecisionOutcomeEntry[];
}

const STATUSES: ReadonlySet<string> = new Set(['adopted', 'degraded', 'cancelled', 'unknown']);
const FLAGS: ReadonlySet<string> = new Set([
  'mapping-rejected',
  'engine-rejected',
  'reselect',
  'fallback',
  'cancelled',
  'unknown',
]);
const SAFE_REASONS: ReadonlySet<string> = new Set([
  'timeout',
  'model-error',
  'retry-fallback',
  'chat-timeout-or-error',
  'unknown',
]);
const ACTION_TYPE = /^[A-Z][A-Z_]{0,31}$/;
const VISIBILITY = /^(public|wolves|seer|witch|hunter|server|self:[1-9])$/;

function safeSeq(value: unknown, allowZero = false): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return undefined;
  if (value < 0 || (!allowZero && value === 0)) return undefined;
  return value;
}

function safeText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}

function safePhase(value: unknown): string {
  const phase = safeText(value, 40);
  return phase !== undefined && /^[A-Z0-9_]+$/.test(phase) ? phase : 'unknown';
}

function safeVisibility(value: unknown): Visibility {
  return typeof value === 'string' && VISIBILITY.test(value) ? (value as Visibility) : 'server';
}

function safeReason(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' && SAFE_REASONS.has(value) ? value : 'unknown';
}

/** 逐字段白名单复制：调用方对象里的提示词、台词或上游错误原文不会进入账本。 */
export function sanitizeDecisionOutcome(entry: DecisionOutcomeEntry): DecisionOutcomeEntry {
  const status = STATUSES.has(entry.status) ? entry.status : 'unknown';
  const decisionSeq = safeSeq(entry.decisionSeq, true) ?? 0;
  const seat = safeSeq(entry.seat, true) ?? 0;
  const day = safeSeq(entry.day, true) ?? 0;
  const anchorSeq = safeSeq(entry.anchorSeq, true) ?? decisionSeq;
  const safe: DecisionOutcomeEntry = {
    decisionSeq,
    seat,
    day,
    phase: safePhase(entry.phase),
    status,
    visibleTo: safeVisibility(entry.visibleTo),
    anchorSeq,
  };
  if (typeof entry.actionType === 'string' && ACTION_TYPE.test(entry.actionType)) {
    safe.actionType = entry.actionType;
  }
  const eventSeq = safeSeq(entry.eventSeq);
  if (eventSeq !== undefined) safe.eventSeq = eventSeq;
  const degradedSeq = safeSeq(entry.degradedSeq);
  if (degradedSeq !== undefined) safe.degradedSeq = degradedSeq;
  const speechSeq = safeSeq(entry.speechSeq);
  if (speechSeq !== undefined) safe.speechSeq = speechSeq;
  const reason = safeReason(entry.reason);
  if (reason !== undefined) safe.reason = reason;
  const selections = safeSeq(entry.selections);
  if (selections !== undefined) safe.selections = selections;
  if (entry.flags !== undefined) {
    const flags = [...new Set(entry.flags.filter((flag: DecisionOutcomeFlag) => FLAGS.has(flag)))];
    if (flags.length > 0) safe.flags = flags;
  }
  return safe;
}

/** 一条决策只保留最终结果；同 `(decisionSeq, seat, phase)` 的重复记录按原位更新。 */
export function withDecisionOutcome<T extends OutcomeCarrier>(
  carrier: T,
  entry: DecisionOutcomeEntry,
): T {
  const safe = sanitizeDecisionOutcome(entry);
  const current = carrier.decisionOutcomes ?? [];
  const index = current.findIndex(
    (existing) =>
      existing.decisionSeq === safe.decisionSeq &&
      existing.seat === safe.seat &&
      existing.phase === safe.phase,
  );
  const decisionOutcomes =
    index === -1
      ? [...current, safe]
      : current.map((existing, position) => (position === index ? safe : existing));
  return { ...carrier, decisionOutcomes };
}

/** 按发生该动作时的权限范围计算可见范围（与 `DEGRADED` 的有效权限共用一份规则）。 */
export function decisionVisibility(
  input: {
    gameId: string;
    phase: string;
    seat: number;
    anchorSeq: number;
  },
  state: GameState,
): Visibility {
  const synthetic = {
    gameId: input.gameId,
    seq: input.anchorSeq,
    ts: 0,
    type: 'DEGRADED',
    visibleTo: 'public',
    payload: { seat: input.seat, phase: input.phase },
  } as EventEnvelope;
  return effectiveVisibility(synthetic, state);
}

function outcomeEvent(entry: DecisionOutcomeEntry, gameId: string): EventEnvelope {
  return {
    gameId,
    seq: entry.anchorSeq,
    ts: 0,
    type: 'PHASE_CHANGED',
    visibleTo: entry.visibleTo,
    payload: {},
  } as EventEnvelope;
}

export function isOutcomeVisible(
  entry: DecisionOutcomeEntry,
  observer: number,
  state: GameState,
  gameId: string = state.gameId,
): boolean {
  try {
    return isVisibleTo(outcomeEvent(entry, gameId), observer as SeatId, state);
  } catch {
    return false;
  }
}

function visibleEntries<T extends OutcomeCarrier>(
  carrier: T,
  observer: number,
  state: GameState,
): DecisionOutcomeEntry[] {
  return (carrier.decisionOutcomes ?? []).filter((entry) =>
    isOutcomeVisible(entry, observer, state, carrier.gameId),
  );
}

/** 观察者的连续/累计最终降级状态；取消与未知结果不增加也不清零。 */
export function degradationStateFor<T extends OutcomeCarrier>(
  carrier: T,
  observer: number,
  state: GameState,
): DegradationState {
  let consecutive = 0;
  let total = 0;
  let warned = false;
  for (const entry of visibleEntries(carrier, observer, state)) {
    if (entry.status === 'degraded') {
      consecutive += 1;
      total += 1;
      warned = warned || consecutive >= UNSTABLE_AFTER;
    } else if (entry.status === 'adopted') {
      consecutive = 0;
    }
  }
  return { consecutive, total, warned };
}

/** `DEGRADED.seq -> 给该观察者的连续计数`，刷新/续传与实时使用同一份计算。 */
export function degradationConsecutiveBySeq<T extends OutcomeCarrier>(
  carrier: T,
  observer: number,
  state: GameState,
): Readonly<Record<number, number>> {
  let consecutive = 0;
  const bySeq: Record<number, number> = {};
  for (const entry of visibleEntries(carrier, observer, state)) {
    if (entry.status === 'degraded') {
      consecutive += 1;
      if (entry.degradedSeq !== undefined) bySeq[entry.degradedSeq] = consecutive;
    } else if (entry.status === 'adopted') {
      consecutive = 0;
    }
  }
  return bySeq;
}

export interface DecisionOutcomeReport {
  gameId: string;
  decisionSeq: number;
  seat: number;
  day: number;
  phase: string;
  status: DecisionOutcomeStatus;
  attempts: DecisionAttemptReport[];
  selections: number;
  totalLatencyMs: number | null;
  actionType?: string;
  eventSeq?: number;
  degradedSeq?: number;
  speechSeq?: number;
  reason?: string;
  flags: DecisionOutcomeFlag[];
  /** 证据不足（缺最终事件/降级记录或只有调用没有结果）时为 true，原因记 `unknown`。 */
  unknown: boolean;
  fallback: boolean;
}

/**
 * 按同一决策核对各次实际请求、重选与最终生效结果（D69）。
 * 只有调用记录、没有可核实的生效/补位证据时记为 `unknown`，不从短句倒推。
 */
export function decisionOutcomeReport<T extends OutcomeCarrier>(
  gameId: string,
  carrier: T,
): DecisionOutcomeReport[] {
  const calls = callsOf(gameId);
  const entries = carrier.decisionOutcomes ?? [];
  const keys = new Set<string>();
  const callsByKey: Record<string, CallMeta[]> = {};
  const entryByKey: Record<string, DecisionOutcomeEntry> = {};
  for (const call of calls) {
    const key = `${call.seq}:${call.seat}`;
    keys.add(key);
    const bucket = callsByKey[key] ?? [];
    bucket.push(call);
    callsByKey[key] = bucket;
  }
  for (const entry of entries) {
    const key = `${entry.decisionSeq}:${entry.seat}`;
    keys.add(key);
    entryByKey[key] = entry;
  }
  return [...keys]
    .map((key) => {
      const [seqRaw, seatRaw] = key.split(':');
      const decisionSeq = Number(seqRaw);
      const seat = Number(seatRaw);
      const entry = entryByKey[key];
      const grouped = [...(callsByKey[key] ?? [])].sort(
        (a, b) => (a.selection ?? 1) - (b.selection ?? 1) || a.attempt - b.attempt,
      );
      const attempts = grouped.map(attemptReport);
      if (entry === undefined) {
        const cancelled =
          grouped.length > 0 && grouped.every((call) => !call.ok && call.failure === 'ABORTED');
        return {
          gameId,
          decisionSeq,
          seat,
          day: 0,
          phase: 'unknown',
          status: cancelled ? ('cancelled' as const) : ('unknown' as const),
          attempts,
          selections: attempts.reduce((max, item) => Math.max(max, item.selection), 0),
          totalLatencyMs:
            attempts.length === 0
              ? null
              : attempts.reduce((sum, item) => sum + (item.latencyMs ?? 0), 0),
          reason: 'unknown',
          flags: cancelled
            ? (['cancelled'] as DecisionOutcomeFlag[])
            : (['unknown'] as DecisionOutcomeFlag[]),
          unknown: true,
          fallback: false,
        };
      }
      const missingEvidence =
        (entry.status === 'adopted' &&
          entry.eventSeq === undefined &&
          entry.speechSeq === undefined) ||
        (entry.status === 'degraded' && entry.degradedSeq === undefined);
      const status: DecisionOutcomeStatus = missingEvidence ? 'unknown' : entry.status;
      const flags = [...(entry.flags ?? [])];
      if (missingEvidence && !flags.includes('unknown')) flags.push('unknown');
      const report: DecisionOutcomeReport = {
        gameId,
        decisionSeq,
        seat,
        day: entry.day,
        phase: entry.phase,
        status,
        attempts,
        selections:
          entry.selections ??
          Math.max(
            attempts.reduce((max, item) => Math.max(max, item.selection), 0),
            attempts.length > 0 ? 1 : 0,
          ),
        totalLatencyMs:
          attempts.length === 0
            ? null
            : attempts.reduce((sum, item) => sum + (item.latencyMs ?? 0), 0),
        flags,
        unknown: status === 'unknown' || missingEvidence,
        fallback: entry.status === 'degraded' || entry.flags?.includes('fallback') === true,
      };
      if (entry.actionType !== undefined) report.actionType = entry.actionType;
      if (entry.eventSeq !== undefined) report.eventSeq = entry.eventSeq;
      if (entry.degradedSeq !== undefined) report.degradedSeq = entry.degradedSeq;
      if (entry.speechSeq !== undefined) report.speechSeq = entry.speechSeq;
      if (entry.reason !== undefined) report.reason = entry.reason;
      if (status === 'degraded' && report.reason === undefined) report.reason = 'unknown';
      if (status === 'unknown') report.reason = 'unknown';
      return report;
    })
    .sort((a, b) => a.decisionSeq - b.decisionSeq || a.seat - b.seat);
}
