import { dayLabel } from '@shared/phase-labels';
import type { ReplaySeat, ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';
import { ROLE_LABELS, TERMS } from '@shared/terms';

import { eventTypeLabel } from './replay-labels';

/**
 * 复盘主视图与终局谢幕纯派生辅助函数（RFC-034 §2.1 / §2.2）。
 *
 * 全部只读取服务端已记录的 `ReplaySnapshot` 与截断投影事件，绝不修改引擎或重新推导规则。
 */

export interface VoteBarItem {
  target: number;
  weightText: string;
  weightValue: number;
  rawVotes: number;
}

export interface CurtainHighlight {
  seat: number;
  badge: string;
  detail: string;
  tone: 'wolf' | 'good' | 'gold';
}

export interface MilestoneTag {
  label: string;
  tone: 'wolf' | 'gold' | 'danger' | 'accent';
}

export function whenLabel(seq: number, timeline: readonly TimelineEntry[]): string {
  let latest = timeline[0];
  for (const entry of timeline) {
    if (entry.seq <= seq) latest = entry;
    else break;
  }
  if (latest === undefined) return '开局';
  return latest.day === 0 ? '开局' : dayLabel(latest.day, latest.phase);
}

/** 从 `VOTE_REVEALED` 时间线文案解析可视化票条数据（保留折算票与原始票）。 */
export function parseVoteSummary(text: string): VoteBarItem[] | null {
  const weightedMarker = '｜折算票（';
  const weightedIdx = text.indexOf(weightedMarker);
  if (weightedIdx >= 0) {
    const after = text.slice(weightedIdx);
    const colon = after.indexOf('）：');
    if (colon < 0) return null;
    const body = after.slice(colon + 2);
    const items: VoteBarItem[] = [];
    const regex = /(\d+)\s*号\s*([0-9]+(?:\.5)?)\s*票（原始\s*(\d+)\s*票）/g;
    for (const match of body.matchAll(regex)) {
      const target = Number(match[1]);
      const weightText = match[2] ?? '0';
      const weightValue = Number(weightText);
      const rawVotes = Number(match[3]);
      if (Number.isFinite(target) && Number.isFinite(weightValue)) {
        items.push({ target, weightText, weightValue, rawVotes });
      }
    }
    if (items.length > 0) {
      return items.sort((a, b) => b.weightValue - a.weightValue || a.target - b.target);
    }
  }

  // 兼容警长唱票（警长票型：2→4、3→4）或无折算字段的旧投票文案（2 号投 4 号，3 号投 4 号）
  const counts = new Map<number, number>();
  if (text.startsWith('警长票型：') || text.startsWith('狼队票型：')) {
    const regex = /(\d+)→(\d+)/g;
    for (const match of text.matchAll(regex)) {
      const target = Number(match[2]);
      if (Number.isFinite(target)) counts.set(target, (counts.get(target) ?? 0) + 1);
    }
  } else if (text.includes('号投 ') && !text.includes('（警长票）') && !text.includes('（狼队）')) {
    const regex = /\d+\s*号投\s*(\d+)\s*号/g;
    for (const match of text.matchAll(regex)) {
      const target = Number(match[1]);
      if (Number.isFinite(target)) counts.set(target, (counts.get(target) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return null;
  return [...counts.entries()]
    .map(([target, count]) => ({
      target,
      weightText: String(count),
      weightValue: count,
      rawVotes: count,
    }))
    .sort((a, b) => b.weightValue - a.weightValue || a.target - b.target);
}

/** 识别时间线里的发言类条目，提取发言席位与公开发言正文。 */
export function extractSpeechSpeaker(
  entry: TimelineEntry,
): { seat: number; kindLabel: string; speechText: string } | null {
  const match = /^(\d+)\s*号(竞选发言|发言|遗言)：([\s\S]+)$/.exec(entry.text);
  if (match === null) return null;
  return {
    seat: Number(match[1]),
    kindLabel: match[2] ?? '发言',
    speechText: match[3] ?? '',
  };
}

const SELF_EXPOSE_RE = new RegExp(`^(\\d+)\\s*号${TERMS.selfExpose.label}$`);

/** 识别某条时间线的关键高光标签（假跳 / 反水查杀 / 公开亮牌）。 */
export function detectMilestoneTag(
  entry: TimelineEntry,
  snapshot: ReplaySnapshot,
): MilestoneTag | null {
  if (SELF_EXPOSE_RE.test(entry.text)) {
    return { label: TERMS.selfExpose.label, tone: 'danger' };
  }
  const speech = extractSpeechSpeaker(entry);
  if (speech === null) return null;
  const seatInfo = snapshot.seats.find((s) => s.seat === speech.seat);
  const thought = pairThoughtForEntry(entry, snapshot.thoughts);
  if (seatInfo === undefined || thought === null) return null;

  const wolfSeats = new Set(snapshot.seats.filter((s) => s.role === 'wolf').map((s) => s.seat));
  const accusedWolfTeammate =
    seatInfo.role === 'wolf' &&
    thought.claim?.checks?.some((c) => c.result === 'wolf' && wolfSeats.has(c.target)) === true;
  if (accusedWolfTeammate) {
    return { label: '反水查杀', tone: 'wolf' };
  }
  if (
    seatInfo.role === 'wolf' &&
    thought.claim?.role !== undefined &&
    thought.claim.role !== 'wolf'
  ) {
    return { label: TERMS.fakeSeerClaim.label, tone: 'gold' };
  }
  return null;
}

/** 为某条时间线匹配最贴近的同席位 AI 结构化推理（仅取 reason/claim/chose，AI-5）。 */
export function pairThoughtForEntry(
  entry: TimelineEntry,
  thoughts: readonly ThoughtEntry[],
): ThoughtEntry | null {
  const exact = thoughts.find((thought) => thought.seq === entry.seq);
  if (exact !== undefined) return exact;

  const speech = extractSpeechSpeaker(entry);
  if (speech === null) return null;

  let best: ThoughtEntry | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const thought of thoughts) {
    if (thought.seat !== speech.seat) continue;
    const gap = Math.abs(thought.seq - entry.seq);
    if (gap <= 6 && gap < bestGap) {
      best = thought;
      bestGap = gap;
    }
  }
  return best;
}

/** 从复盘快照纯前端派生本局高光勋章（用于终局 9 人翻牌谢幕板）。 */
export function deriveHighlights(snapshot: ReplaySnapshot): CurtainHighlight[] {
  const badges: CurtainHighlight[] = [];
  const seen = new Set<string>();
  const add = (item: CurtainHighlight) => {
    const key = `${item.seat}:${item.badge}`;
    if (seen.has(key)) return;
    seen.add(key);
    badges.push(item);
  };

  const seatMap = new Map<number, ReplaySeat>(snapshot.seats.map((s) => [s.seat, s]));
  const wolfSeats = new Set(snapshot.seats.filter((s) => s.role === 'wolf').map((s) => s.seat));

  // 1. 假跳演技：狼阵营成员在结构化 claim 里假冒好人阵营身份
  for (const thought of snapshot.thoughts) {
    const info = seatMap.get(thought.seat);
    if (
      info?.role === 'wolf' &&
      thought.claim?.role !== undefined &&
      thought.claim.role !== 'wolf'
    ) {
      const fakeLabel = ROLE_LABELS[thought.claim.role] ?? thought.claim.role;
      add({
        seat: thought.seat,
        badge: `${TERMS.fakeSeerClaim.label}演技`,
        detail: `假跳${fakeLabel}带节奏`,
        tone: 'wolf',
      });
      break;
    }
  }

  // 2. 精准查杀：真神职查验命中狼阵营
  const seerSeat = snapshot.seats.find((s) => s.role === 'seer');
  if (seerSeat !== undefined) {
    const hitWolf = snapshot.timeline.find((entry) => {
      const m = /^查验\s*(\d+)\s*号：(.+)$/.exec(entry.text);
      return m !== null && wolfSeats.has(Number(m[1]));
    });
    if (hitWolf !== undefined) {
      add({
        seat: seerSeat.seat,
        badge: '精准查杀',
        detail: hitWolf.text,
        tone: 'good',
      });
    }
  }

  // 3. 精准用毒：药剂精准命中狼阵营
  const witchSeat = snapshot.seats.find((s) => s.role === 'witch');
  if (witchSeat !== undefined) {
    const poisonHit = snapshot.timeline.find((entry) => {
      const m = /^毒药\s*→\s*(\d+)\s*号$/.exec(entry.text);
      return m !== null && wolfSeats.has(Number(m[1]));
    });
    if (poisonHit !== undefined) {
      add({
        seat: witchSeat.seat,
        badge: '一毒定音',
        detail: poisonHit.text,
        tone: 'good',
      });
    }
  }

  // 4. 公开亮牌
  const exposeEntry = snapshot.timeline.find((entry) => SELF_EXPOSE_RE.test(entry.text));
  if (exposeEntry !== undefined) {
    const seat = Number(SELF_EXPOSE_RE.exec(exposeEntry.text)?.[1] ?? 0);
    if (seat > 0) {
      add({
        seat,
        badge: `决绝${TERMS.selfExpose.label}`,
        detail: '白昼亮牌强切黑夜',
        tone: 'wolf',
      });
    }
  }

  // 5. 胜方幸存 MVP（兜底保证每局至少有高光徽章）
  if (badges.length < 2) {
    const winningSurvivors = snapshot.seats.filter((seat) =>
      snapshot.result === 'wolf'
        ? seat.role === 'wolf' && seat.alive
        : seat.role !== 'wolf' && seat.alive,
    );
    for (const survivor of winningSurvivors.slice(0, 2)) {
      add({
        seat: survivor.seat,
        badge: snapshot.result === 'wolf' ? '潜伏终局' : '稳守阵线',
        detail: `${survivor.roleLabel}存活至终局`,
        tone: 'gold',
      });
    }
  }

  return badges.slice(0, 4);
}

/** 把视角投影里单条事件格式化为易读中文正文（无payload细节时保留纯事件标签）。 */
export function formatPerspectiveEvent(event: {
  seq: number;
  type: string;
  payload: unknown;
}): string {
  const label = eventTypeLabel(event.type);
  const payload =
    typeof event.payload === 'object' && event.payload !== null
      ? (event.payload as Record<string, unknown>)
      : {};

  switch (event.type) {
    case 'SPEECH':
    case 'SHERIFF_SPEECH':
    case 'LAST_WORDS':
    case 'WOLF_CHAT_POSTED': {
      const seat = payload['seat'];
      const text = payload['text'];
      if (typeof seat === 'number' && typeof text === 'string' && text.trim() !== '') {
        return `${label} · ${seat} 号：${text}`;
      }
      return label;
    }
    case 'SEER_CHECKED': {
      const target = payload['target'];
      const result = payload['result'];
      if (typeof target === 'number') {
        return `${label} · ${target} 号是${result === 'wolf' ? ROLE_LABELS.wolf : '好人'}`;
      }
      return label;
    }
    case 'WITCH_POTION_USED': {
      const potion = payload['potion'] === 'heal' ? '解药' : '毒药';
      const target = payload['target'];
      if (typeof target === 'number') return `${label} · ${potion} → ${target} 号`;
      return label;
    }
    case 'VOTE_CAST':
    case 'SHERIFF_VOTE_CAST':
    case 'WOLF_VOTE_CAST': {
      const seat = payload['seat'];
      const target = payload['target'];
      if (typeof seat === 'number' && (typeof target === 'number' || target === 'abstain')) {
        return `${label} · ${seat} 号${target === 'abstain' ? '弃权' : `投 ${target} 号`}`;
      }
      return label;
    }
    case 'DAY_STARTED': {
      const day = payload['day'];
      const died = Array.isArray(payload['diedLastNight']) ? payload['diedLastNight'] : null;
      if (typeof day === 'number' && died !== null) {
        return died.length === 0
          ? `${label} · 第 ${day} 天平安夜`
          : `${label} · 第 ${day} 天 ${died.join('、')} 号出局`;
      }
      return label;
    }
    case 'PLAYER_DIED': {
      const seat = payload['seat'];
      if (typeof seat === 'number') return `${label} · ${seat} 号`;
      return label;
    }
    case 'SHERIFF_ELECTED': {
      const seat = payload['seat'];
      if (typeof seat === 'number') return `${label} · ${seat} 号`;
      return label;
    }
    case 'SELF_EXPOSE': {
      const seat = payload['seat'];
      if (typeof seat === 'number') return `${label} · ${seat} 号`;
      return label;
    }
    default:
      return label;
  }
}
