import type { EventEnvelope, GameEventMap } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { ROLE_LABELS } from '@shared/terms';

import { dateText, eventDate, openingWolfSeq, type EventDate } from './event-date';
import { buildBoard, isSheriffElectionPhase } from './game-state';

export {
  buildSpeechLines,
  buildWolfLines,
  LIVE_STREAM_LINE_ID,
  type SpeechLine,
} from './speech-history';

export interface SpeechCopy {
  heading: string;
  hint: string;
  submitLabel: string;
  skipLabel: string;
}

/** 竞选 / PK / 归票复用同一个输入框，只换文案（RFC-022 §7）。 */
export function speechCopyFor(phase: string): SpeechCopy {
  switch (phase) {
    case 'DAY_SHERIFF_SPEECH':
      return {
        heading: '竞选发言',
        hint: '你是警上候选人：说说你为什么适合当警长，以及你打算怎么带队。',
        submitLabel: '发言',
        skipLabel: '跳过',
      };
    case 'DAY_SHERIFF_PK':
      return {
        heading: 'PK 发言',
        hint: '平票了：再说一轮，争取警下的票。',
        submitLabel: '发言',
        skipLabel: '跳过',
      };
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return {
        heading: '警长归票发言',
        hint: '所有人都说完了。这是你额外的一次归票发言，说完就进入投票。',
        submitLabel: '归票发言',
        skipLabel: '跳过',
      };
    case 'DAY_LAST_WORDS':
      return {
        heading: '遗言',
        hint: '你已经出局。这是你最后一段公开发言：可以留下判断、提醒或怀疑对象。',
        submitLabel: '发表遗言',
        skipLabel: '跳过',
      };
    default:
      return {
        heading: '你的发言',
        hint: '可以说说：你怀疑谁、为什么；你相信谁、为什么。',
        submitLabel: '发言',
        skipLabel: '过',
      };
  }
}

/** 狼队白天可翻牌的相位清单（RFC-022 §2.2）；归票阶段引擎只收发言。 */
export function canSelfExpose(phase: string): boolean {
  return (
    phase === 'DAY_SPEECH' ||
    phase === 'DAY_PK_SPEECH' ||
    phase === 'DAY_VOTE' ||
    isSheriffElectionPhase(phase)
  );
}

/**
 * 当前这一轮狼队事件（RUL-13）。
 *
 * 唱票（`WOLF_VOTE_REVEALED`）或刀口落定（`WOLF_KILL_CHOSEN`）会开启新一轮，
 * 跨夜与跨轮必须重置，否则界面会混入上一轮票型。
 */
export function currentNightWolfEvents<T extends { type: string; payload: unknown }>(
  events: T[],
): T[] {
  let start = 0;
  events.forEach((event, index) => {
    if (event.type === 'WOLF_VOTE_REVEALED' || event.type === 'WOLF_KILL_CHOSEN') {
      start = index + 1;
    }
  });
  return events.slice(start);
}

/** 狼队重投保留并列目标的意向。唱票后所有人都要重新确认（RFC-019）。 */
export function currentWolfVotes(events: EventEnvelope[]) {
  const votes = new Map<number, GameEventMap['WOLF_VOTE_CAST']>();
  let boundary = 0;
  let tied: GameEventMap['WOLF_VOTE_REVEALED']['tied'];
  for (const event of events) {
    if (event.type === 'WOLF_VOTE_REVEALED' || event.type === 'WOLF_KILL_CHOSEN') {
      votes.clear();
      boundary = event.seq;
      tied = undefined;
      if (event.type === 'WOLF_VOTE_REVEALED') {
        const result = event.payload as GameEventMap['WOLF_VOTE_REVEALED'];
        tied = result.tied;
        for (const vote of result.votes) {
          if (vote.target !== 'abstain' && tied?.includes(vote.target))
            votes.set(vote.seat, { ...vote, confirmed: false });
        }
      }
    }
    if (event.type === 'WOLF_VOTE_CAST') {
      const vote = event.payload as GameEventMap['WOLF_VOTE_CAST'];
      votes.set(vote.seat, { ...vote, confirmed: vote.confirmed !== false });
    }
    if (event.type === 'WOLF_VOTE_CONFIRMED') {
      const payload = event.payload as { seat: number };
      const existing = votes.get(payload.seat);
      if (existing !== undefined) votes.set(payload.seat, { ...existing, confirmed: true });
    }
  }
  return { votes: [...votes.values()], boundary, tied };
}

/** 公开投影不含夜间换相。只有默认动作、入夜和同席补位完整吻合才沿用动作时间。 */
function beforeNight(
  action: EventEnvelope | undefined,
  night: EventEnvelope | undefined,
  fault: EventEnvelope,
) {
  if (
    fault.type !== 'DEGRADED' ||
    fault.visibleTo !== 'public' ||
    night?.type !== 'NIGHT_STARTED' ||
    !action ||
    action.visibleTo !== 'public' ||
    night.visibleTo !== 'public' ||
    action.gameId !== fault.gameId ||
    night.gameId !== fault.gameId ||
    night.seq !== action.seq + 1 ||
    fault.seq !== night.seq + 2
  )
    return;
  const mark = fault.payload as GameEventMap['DEGRADED'];
  if (mark.speechSeq !== undefined) return;
  if (
    mark.phase === 'DAY_BADGE_TRANSFER' &&
    action.type === 'BADGE_DESTROYED' &&
    (action.payload as GameEventMap['BADGE_DESTROYED']).seat === mark.seat
  )
    return action.seq;
  if (mark.phase === 'DAY_HUNTER_SHOOT' && action.type === 'HUNTER_SHOOT') {
    const shot = action.payload as GameEventMap['HUNTER_SHOOT'];
    if (shot.seat === mark.seat && shot.target === null) return action.seq;
  }
}

export function buildEventTimes(safeView: ProjectedContext | null): Map<number, string> {
  if (safeView === null) return new Map<number, string>();
  const times = new Map<number, string>();
  const all = [...safeView.publicEvents, ...safeView.privateEvents].sort((a, b) => a.seq - b.seq);
  const opening = openingWolfSeq(all, safeView.day);
  let date: EventDate = { day: null };
  for (const [index, event] of all.entries()) {
    date = event.seq === opening ? { day: 1, night: true } : eventDate(date, event);
    const origin = beforeNight(all[index - 2], all[index - 1], event);
    const original = origin === undefined ? undefined : times.get(origin);
    times.set(event.seq, original ?? dateText(date));
  }
  return times;
}

/** 没有台词时也告诉玩家当前阶段与行动方。 */
export function phaseHintOf(ctx: ProjectedContext, board: ReturnType<typeof buildBoard>): string {
  const day = `第 ${ctx.day} 天`;
  const night = `第 ${ctx.day} 夜`;
  if (ctx.phase === 'NIGHT') {
    switch (ctx.pending) {
      case 'chat':
        return `${night} · 狼队正在讨论今晚行动。`;
      case 'kill':
      case 'wolf-vote':
      case 'wolf-runoff':
        return `${night} · 狼队正在选择袭击目标。`;
      case 'check':
        return `${night} · ${ROLE_LABELS.seer}正在查验一名玩家的身份。`;
      case 'witch':
        return `${night} · ${ROLE_LABELS.witch}正在决定是否用药。`;
      case 'shoot':
        return `${night} · ${ROLE_LABELS.hunter}正在决定是否开枪。`;
      default:
        return `${night} · 夜间行动正在结算。`;
    }
  }
  switch (ctx.phase) {
    case 'NIGHT_WOLF_CHAT':
      return `${night} · 狼队正在讨论今晚行动。`;
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF':
      return `${night} · 狼队正在投票选择袭击目标。`;
    case 'NIGHT_SEER':
      return `${night} · ${ROLE_LABELS.seer}正在查验一名玩家的身份。`;
    case 'NIGHT_WITCH':
      return `${night} · ${ROLE_LABELS.witch}正在决定是否用药。`;
    case 'NIGHT_HUNTER_SHOOT':
      return `${night} · ${ROLE_LABELS.hunter}正在决定是否开枪。`;
    case 'NIGHT_RESOLVE':
      return `${night} · 夜间行动正在结算。`;
    case 'DAY_ANNOUNCE':
      return `${day} · 正在公布昨夜死讯。`;
    case 'DAY_SHERIFF_SIGNUP':
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_WITHDRAW':
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF':
      return `${day} · 警长竞选正在进行。`;
    case 'DAY_SPEECH':
    case 'DAY_PK_SPEECH':
      return board.speakingSeat === null
        ? `${day} · 正在轮流发言。`
        : `${day} · ${board.speakingSeat} 号正在发言。`;
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
      return `${day} · 正在投票决定本轮出局者。`;
    case 'DAY_LAST_WORDS':
      return `${day} · 出局玩家正在发表遗言。`;
    case 'FINISHED':
      return '本局已经结束。';
    default:
      return `${day} · 等待下一步行动。`;
  }
}
