import type { Action } from '@shared/actions';
import type { GameState } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope, type SpeechPayload } from '@shared/events';
import type { AgentDecision } from '../orchestrator';
import {
  decisionVisibility,
  type DecisionOutcomeEntry,
  type DecisionOutcomeFlag,
} from './decision-outcome';
import { finalFailureReason } from './failure-reason';

export interface DecisionOrigin {
  seq: number;
  mappingRejected?: boolean;
  engineRejected?: boolean;
  reselected?: boolean;
}

export interface ActionSettlement {
  origin: DecisionOrigin;
  status: DecisionOutcomeEntry['status'];
  flags: DecisionOutcomeFlag[];
  reason?: string;
}

/** 只保留决定的结果和引用。模型理由仍由独立的 AI_THOUGHT 记录。 */
export function decisionOptions(
  action: Action,
  decision: AgentDecision,
  origin: DecisionOrigin,
  degraded = false,
) {
  const mapped = origin.mappingRejected || decision.mappingRejected;
  const failed = degraded || decision.degraded || decision.timedOut;
  const status = failed
    ? 'degraded'
    : decision.cancelled
      ? 'cancelled'
      : decision.action === undefined
        ? 'unknown'
        : 'adopted';
  const flags: DecisionOutcomeFlag[] = [];
  if (mapped) flags.push('mapping-rejected');
  if (origin.engineRejected) flags.push('engine-rejected');
  if (origin.reselected) flags.push('reselect');
  if (failed) flags.push('fallback');
  if (status === 'cancelled' || status === 'unknown') flags.push(status);
  const settlement: ActionSettlement = {
    origin,
    status,
    flags,
    ...(failed
      ? { reason: finalFailureReason(decision, Boolean(mapped || origin.engineRejected)) }
      : {}),
  };
  return {
    settlement,
    ...(action.type === 'SPEECH'
      ? {
          speechSource:
            failed || status === 'cancelled' ? ('system' as const) : ('speaker' as const),
        }
      : {}),
  };
}

/** 只为引擎接纳的 AI 行动结算。事件可能跨阶段，归属和日期取行动前的状态。 */
export function settleAction(
  gameId: string,
  action: Action,
  before: GameState,
  after: GameState,
  events: EventEnvelope[],
  input: ActionSettlement,
) {
  if (!('seat' in action) || events.some((e) => e.type === 'REJECTED')) return;
  const { seat } = action;
  const { phase, day } = before;
  const speech =
    action.type === 'SPEECH'
      ? events.find((e) => isSpeechEvent(e) && (e.payload as SpeechPayload).seat === seat)
      : undefined;
  const eventSeq = speech?.seq ?? events[0]?.seq;
  const degradedSeq = input.status === 'degraded' ? after.seq + 1 : undefined;
  const anchorSeq = degradedSeq ?? eventSeq ?? after.seq;
  const visibleTo = decisionVisibility({ gameId, phase, seat, anchorSeq }, after);
  const outcome: DecisionOutcomeEntry = {
    seat,
    phase,
    day,
    decisionSeq: input.origin.seq,
    anchorSeq,
    visibleTo,
    status: input.status,
    actionType: action.type,
    ...(eventSeq === undefined ? {} : { eventSeq }),
    ...(speech ? { speechSeq: speech.seq } : {}),
    ...(degradedSeq === undefined ? {} : { degradedSeq }),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.flags.length ? { flags: input.flags } : {}),
  };
  const problem: EventEnvelope | undefined =
    degradedSeq === undefined
      ? undefined
      : {
          gameId,
          seq: degradedSeq,
          ts: Date.now(),
          type: 'DEGRADED',
          visibleTo,
          payload: {
            seat,
            phase,
            reason: input.reason,
            ...(action.type === 'SPEECH' ? { fallbackText: action.text } : {}),
            ...(speech ? { speechSeq: speech.seq } : {}),
          },
        };
  return { outcome, problem };
}
