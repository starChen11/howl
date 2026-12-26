import {
  degradationActionForPhase,
  degradationDetailText,
  degradationReasonLabel,
  isKnownPhase,
  normalizeDegradationReason,
} from '@shared/degradation';
import { isSpeechEvent, type GameEventMap } from '@shared/events';
import { phaseLabel } from '@shared/phase-labels';
import type { ProjectedContext } from '@shared/project';

import type { StreamState } from './use-stream';

type Fault = GameEventMap['DEGRADED'] | NonNullable<StreamState['latestFallback']>;

export interface FallbackNotice {
  seq: number;
  summary: string;
  detail: string;
  speech: boolean;
}

function actionText(fault: Fault, source: 'system' | 'uncertain' | undefined) {
  if (fault.reason === 'cancelled') return '本轮已取消';
  if (source === 'uncertain') return '来源存疑';
  if (source === 'system') return '系统代发';
  switch (fault.phase) {
    case 'DAY_SHERIFF_SIGNUP':
      return '系统按规则不上警';
    case 'DAY_SHERIFF_WITHDRAW':
      return '系统按规则不退水';
    default: {
      const action = degradationActionForPhase(fault.phase);
      if (action === 'vote') return '系统按规则补票';
      return action === 'action' ? '系统执行默认动作' : '动作未知';
    }
  }
}

/** 只读有权查看的投影和当前会话流，不按座号、同文或相邻位置配对。 */
export function fallbackNotices(
  view: ProjectedContext | null,
  times: ReadonlyMap<number, string>,
  latest: StreamState['latestFallback'],
): FallbackNotice[] {
  if (view === null) return [];
  const faults = new Map<number, Fault>();
  const speeches = new Map<number, GameEventMap['SPEECH']>();
  for (const event of [...view.publicEvents, ...view.privateEvents]) {
    if (isSpeechEvent(event)) speeches.set(event.seq, event.payload as GameEventMap['SPEECH']);
    if (event.type === 'DEGRADED') faults.set(event.seq, event.payload as Fault);
  }
  // 流先到时先显示，轮询追上后同一条公告只用投影，不重复追加。
  if (latest && !faults.has(latest.id)) faults.set(latest.id, latest);
  return [...faults]
    .sort(([a], [b]) => b - a)
    .map(([seq, fault]) => {
      const phase = isKnownPhase(fault.phase) ? fault.phase : undefined;
      const action = degradationActionForPhase(phase);
      const reason = normalizeDegradationReason(fault.reason);
      const original = fault.speechSeq === undefined ? undefined : speeches.get(fault.speechSeq);
      const linked =
        action === 'speech' &&
        fault.speechSeq !== undefined &&
        (original
          ? original.seat === fault.seat && original.speechSource === 'system'
          : !times.has(seq));
      const source = linked
        ? 'system'
        : action === 'speech' || fault.fallbackText !== undefined || fault.speechSeq !== undefined
          ? 'uncertain'
          : undefined;
      const when =
        times.get(linked && fault.speechSeq !== undefined ? fault.speechSeq : seq) ??
        (times.has(seq) ? '时间未知' : '刚刚');
      const label = phase === undefined ? '阶段未知' : phaseLabel(phase);
      const replacement = actionText(fault, source);
      const shortText = linked ? (original?.text ?? fault.fallbackText) : undefined;
      const detail = degradationDetailText({
        seat: fault.seat,
        reason,
        action,
        ...(source === undefined ? {} : { source }),
        ...(shortText === undefined ? {} : { fallbackText: shortText }),
      });
      const summary =
        reason === 'cancelled'
          ? `${fault.seat} 号 · ${replacement}`
          : `${fault.seat} 号 · ${degradationReasonLabel(reason)} · ${replacement}`;
      return {
        seq,
        summary,
        speech: action === 'speech',
        detail: `${when} · ${label} · ${detail}`,
      };
    });
}
