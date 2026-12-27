import { isPublicSpeechPhase } from '@shared/degradation';
import {
  isSpeechEvent,
  SELF_VISIBILITY_PREFIX,
  type EventEnvelope,
  type GameEventMap,
  type SpeechPayload,
} from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import type { StreamState } from './use-stream';

export type ValidSpeechSource = NonNullable<SpeechPayload['speechSource']>;

/** 同局校验：未传 gameId 时保留旧单测兼容，传入时严格比对。 */
export function isSameGameEvent(event: { gameId?: string }, gameId?: string): boolean {
  return gameId === undefined || event.gameId === gameId;
}

export function isValidSpeechSource(value: unknown): value is ValidSpeechSource {
  return value === 'speaker' || value === 'system' || value === 'uncertain';
}

/** 只有明确为 speaker 或旧记录缺省来源的发言才允许进入语音队列。 */
export function isPlayableSpeechSource(value: unknown): boolean {
  return value === undefined || value === 'speaker';
}

/** 收集同局公开 DEGRADED 按原发言序号关联的未标注发言，避免老视图误播。 */
export function degradedSpeechSeqs(ctx: ProjectedContext, gameId?: string): ReadonlySet<number> {
  const speeches = new Map<number, { seat: number; speechSource: unknown }>();
  for (const event of ctx.publicEvents) {
    if (!isSameGameEvent(event, gameId) || event.visibleTo !== 'public') continue;
    if (!isSpeechEvent(event)) continue;
    const payload = event.payload as SpeechPayload;
    speeches.set(event.seq, { seat: payload.seat, speechSource: payload.speechSource });
  }
  const linked = new Set<number>();
  for (const event of ctx.publicEvents) {
    if (!isSameGameEvent(event, gameId) || event.visibleTo !== 'public') continue;
    if (event.type !== 'DEGRADED') continue;
    const fault = event.payload as GameEventMap['DEGRADED'];
    if (fault.speechSeq === undefined || !Number.isSafeInteger(fault.speechSeq)) continue;
    if (fault.speechSeq >= event.seq) continue;
    const target = speeches.get(fault.speechSeq);
    if (target === undefined || target.seat !== fault.seat) continue;
    if (target.speechSource === undefined) linked.add(fault.speechSeq);
  }
  return linked;
}

/** 解析单条公开发言的可信来源：显式 speechSource 优先，其次核对同局 DEGRADED.speechSeq。 */
export function resolvedSpeechSource(
  event: EventEnvelope,
  publicEvents: readonly EventEnvelope[],
  gameId?: string,
): ValidSpeechSource | undefined {
  const payload = event.payload as SpeechPayload;
  if (isValidSpeechSource(payload.speechSource)) return payload.speechSource;
  if (payload.speechSource !== undefined) return 'uncertain';
  for (const marker of publicEvents) {
    if (!isSameGameEvent(marker, gameId)) continue;
    if (marker.type !== 'DEGRADED') continue;
    if ((marker.visibleTo as string | undefined) !== undefined && marker.visibleTo !== 'public') {
      continue;
    }
    const fault = marker.payload as GameEventMap['DEGRADED'];
    if (fault.speechSeq !== event.seq || marker.seq <= event.seq) continue;
    if (fault.seat !== payload.seat) continue;
    return fault.fallbackText === undefined || fault.fallbackText === payload.text
      ? 'system'
      : 'uncertain';
  }
  return undefined;
}

function visibleScopeAllowed(
  visibleTo: string | undefined,
  self: ProjectedContext['self'],
  allowSpectatorWolf: boolean,
): boolean {
  if (visibleTo === undefined || visibleTo === 'public') return true;
  if (visibleTo === 'server') return false;
  if (visibleTo === 'wolves') return self.role === 'wolf' && (self.alive || allowSpectatorWolf);
  if (visibleTo === 'seer') return self.role === 'seer';
  if (visibleTo === 'witch') return self.role === 'witch';
  if (visibleTo === 'hunter') return self.role === 'hunter';
  if (visibleTo.startsWith(SELF_VISIBILITY_PREFIX)) {
    return visibleTo === `${SELF_VISIBILITY_PREFIX}${self.seat}`;
  }
  return false;
}

/** 核对降级记录对当前观察者是否可见，防止私密或夜间故障扩大可见范围。 */
export function canSeeDegraded(
  fault: { seat: number; phase?: string | undefined },
  visibleTo: string | undefined,
  self: ProjectedContext['self'],
  allowSpectatorWolf = false,
): boolean {
  if (!visibleScopeAllowed(visibleTo, self, allowSpectatorWolf)) return false;
  const phase = fault.phase;
  if (phase === undefined) return visibleTo === undefined || visibleTo === 'public';
  switch (phase) {
    case 'NIGHT_WOLF_CHAT':
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF':
      return self.role === 'wolf' && (self.alive || allowSpectatorWolf);
    case 'NIGHT_SEER':
      return self.role === 'seer' && fault.seat === self.seat;
    case 'NIGHT_WITCH':
      return self.role === 'witch' && fault.seat === self.seat;
    case 'NIGHT_HUNTER_SHOOT':
    case 'NIGHT':
      return false;
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF':
      return fault.seat === self.seat;
    case 'DAY_HUNTER_SHOOT':
    case 'DAY_SHERIFF_SIGNUP':
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_WITHDRAW':
    case 'DAY_SHERIFF_PK':
    case 'DAY_LAST_WORDS':
    case 'DAY_BADGE_TRANSFER':
    case 'DAY_SHERIFF_ORDER':
    case 'DAY_SPEECH':
    case 'DAY_SHERIFF_FINAL_SPEECH':
    case 'DAY_PK_SPEECH':
      return true;
    default:
      return false;
  }
}

/** 过滤顶栏补位提示的投影输入，移除跨局与无权查看的私密故障。 */
export function sanitizeViewForFallbacks(
  view: ProjectedContext | null,
  gameId?: string,
): ProjectedContext | null {
  if (view === null) return null;
  const keep = (event: EventEnvelope) => {
    if (!isSameGameEvent(event, gameId)) return false;
    if (event.type !== 'DEGRADED') return true;
    const fault = event.payload as GameEventMap['DEGRADED'];
    return canSeeDegraded(fault, event.visibleTo, view.self, false);
  };
  return {
    ...view,
    publicEvents: view.publicEvents.filter(keep),
    privateEvents: view.privateEvents.filter(keep),
  };
}

/** 过滤实时 SSE 降级提示，避免无权者看到私密阶段或出局狼在默认观战自动弹出队内故障。 */
export function authorizedStreamFallback(
  view: ProjectedContext | null,
  latest: StreamState['latestFallback'],
): StreamState['latestFallback'] {
  if (view === null || latest === null) return null;
  return canSeeDegraded(latest, undefined, view.self, false) ? latest : null;
}

/** SSE 消息入口的权限守卫：阻止无权私密降级污染状态机或触发告警。 */
export function canAcceptStreamMessage(
  message: { type: string; seat?: number | undefined; phase?: string | undefined },
  view: ProjectedContext | null,
): boolean {
  if (message.type !== 'degraded') return true;
  if (view === null) return false;
  if (typeof message.seat !== 'number') return false;
  return canSeeDegraded(
    {
      seat: message.seat,
      ...(message.phase === undefined ? {} : { phase: message.phase }),
    },
    undefined,
    view.self,
    false,
  );
}

/** 只有公开发言阶段的降级短句才允许作为公开历史临时行。 */
export function isPublicSpeechFallbackStream(stream: StreamState): boolean {
  if (!stream.fallbackText?.trim()) return false;
  const phase = stream.latestFallback?.phase;
  return phase === undefined || isPublicSpeechPhase(phase);
}
