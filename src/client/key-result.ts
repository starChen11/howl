import type { ProjectedContext } from '@shared/project';
import { conditionLabel, dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';

export interface KeyResult {
  seq: number;
  title: string;
  body: string;
  tone: 'info' | 'danger' | 'good';
}

type PublicEvent = ProjectedContext['publicEvents'][number];

export function nightResult(seq: number, day: number): KeyResult {
  return {
    seq,
    title: dayLabel(day, 'NIGHT_WOLF_CHAT'),
    body: `天黑请闭眼，${ROLE_LABELS.wolf}开始行动。`,
    tone: 'info',
  };
}

function isNight(event: PublicEvent): boolean {
  return (
    event.type === 'NIGHT_STARTED' ||
    (event.type === 'PHASE_CHANGED' && (event.payload as { to?: string }).to === 'NIGHT_WOLF_CHAT')
  );
}

/** 首次打开旧牌局只从最近一组相连的结果开始，不补弹整局历史。之后只按已确认的序号前进。 */
export function firstResultSeq(events: PublicEvent[], day: number): number {
  let start: number | undefined;
  let hasFact = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (!event || event.visibleTo !== 'public') continue;
    if (!describeResult(event, day)) {
      if (
        start !== undefined &&
        event.type !== 'PHASE_CHANGED' &&
        event.type !== 'SHERIFF_ELECTION_FAILED'
      )
        break;
      continue;
    }
    if (isNight(event)) {
      if (hasFact) break;
    } else {
      if (hasFact && event.type === 'DAY_STARTED') break;
      hasFact = true;
    }
    start = event.seq;
  }
  return start ?? 0;
}

/** 一次公开动作可同时产生开枪、死亡与入夜。完整呈现事实，入夜留给下一次确认后的独立计时。 */
export function latestKeyResult(events: PublicEvent[], day = 1): KeyResult | null {
  const facts: KeyResult[] = [];
  const shots = new Set<number>();
  const exposed = new Set<number>();
  let headline: KeyResult | undefined;
  let night: KeyResult | null = null;
  let seq = 0;
  for (const event of events) {
    if (event.visibleTo !== 'public') continue;
    const result = describeResult(event, day);
    if (!result) continue;
    if (isNight(event)) {
      night = result;
      continue;
    }
    seq = event.seq;
    if (event.type === 'PLAYER_DIED') {
      const { seat, cause } = event.payload as { seat: number; cause: string };
      if ((cause === 'shoot' && shots.has(seat)) || (cause === 'self-expose' && exposed.has(seat)))
        continue;
    }
    if (event.type === 'HUNTER_SHOOT') {
      const { target } = event.payload as { target: number | null };
      if (target !== null) shots.add(target);
    }
    if (event.type === 'SELF_EXPOSE') exposed.add((event.payload as { seat: number }).seat);
    if (
      event.type === 'GAME_ENDED' ||
      event.type === 'HUNTER_SHOOT' ||
      event.type === 'SELF_EXPOSE'
    ) {
      headline = result;
    } else if (!headline && event.type === 'DAY_STARTED') {
      headline = result;
    }
    facts.push(result);
  }
  const primary =
    headline ??
    facts.find((f) => f.tone === 'danger') ??
    facts.find((f) => f.tone === 'good') ??
    facts.at(-1);
  if (!primary) return night;
  return {
    seq,
    title: primary.title,
    body: facts.map((f) => f.body).join('\n'),
    tone: facts.some((f) => f.tone === 'danger')
      ? 'danger'
      : facts.some((f) => f.tone === 'good')
        ? 'good'
        : 'info',
  };
}

function describeResult(event: PublicEvent, day: number): KeyResult | null {
  const { seq } = event;
  if (isNight(event)) return nightResult(seq, day);
  if (event.type === 'DAY_STARTED') {
    const died = (event.payload as { diedLastNight?: number[] }).diedLastNight ?? [];
    return {
      seq,
      title: '天亮了',
      body: died.length === 0 ? '昨晚是平安夜，没有人出局。' : `昨晚 ${died.join('、')} 号出局。`,
      tone: died.length === 0 ? 'info' : 'danger',
    };
  }
  if (event.type === 'PLAYER_DIED') {
    const payload = event.payload as { seat: number; cause: string };
    const verb =
      payload.cause === 'lynch'
        ? '被放逐'
        : payload.cause === 'shoot'
          ? `被${ROLE_LABELS.hunter}带走`
          : payload.cause === 'poison'
            ? '被毒'
            : payload.cause === 'self-expose'
              ? '自曝出局'
              : '出局';
    return {
      seq,
      title: '有人出局',
      body: `${payload.seat} 号${verb}。`,
      tone: 'danger',
    };
  }
  if (event.type === 'SELF_EXPOSE') {
    const seat = (event.payload as { seat: number }).seat;
    return {
      seq,
      title: `${ROLE_LABELS.wolf}自曝`,
      body: `${seat} 号自曝出局，白天立即结束。`,
      tone: 'danger',
    };
  }
  if (event.type === 'HUNTER_SHOOT') {
    const payload = event.payload as { seat: number; target: number | null };
    return {
      seq,
      title: `${ROLE_LABELS.hunter}开枪`,
      body:
        payload.target === null
          ? `${payload.seat} 号${ROLE_LABELS.hunter}选择不开枪。`
          : `${payload.seat} 号${ROLE_LABELS.hunter}开枪带走 ${payload.target} 号。`,
      tone: 'danger',
    };
  }
  if (event.type === 'SHERIFF_ELECTED') {
    return {
      seq,
      title: '警长当选',
      body: `${(event.payload as { seat: number }).seat} 号当选警长（放逐票 1.5 票）。`,
      tone: 'good',
    };
  }
  if (event.type === 'BADGE_TRANSFERRED') {
    const payload = event.payload as { from: number; to: number };
    return {
      seq,
      title: '警徽移交',
      body: `${payload.from} 号把警徽移交给 ${payload.to} 号。`,
      tone: 'info',
    };
  }
  if (event.type === 'BADGE_DESTROYED') {
    return {
      seq,
      title: '警徽被撕毁',
      body: `${(event.payload as { seat: number }).seat} 号撕毁警徽，本局不再有警长。`,
      tone: 'info',
    };
  }
  if (event.type === 'GAME_ENDED') {
    const payload = event.payload as { result: 'wolf' | 'good'; condition: string };
    return {
      seq,
      title: '对局结束',
      body: `${payload.result === 'wolf' ? `${ROLE_LABELS.wolf}阵营` : '好人阵营'}胜利：${conditionLabel(payload.condition)}。`,
      tone: payload.result === 'wolf' ? 'danger' : 'good',
    };
  }
  return null;
}
