import type { Claim } from '@shared/events';
import { dayLabel } from '@shared/phase-labels';
import type { ReplaySeat, ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';
import { ROLE_LABELS, TERMS } from '@shared/terms';

export { formatPerspectiveEvent } from './replay-labels';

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

/** 判定一次推理是否构成假跳查验神职（对齐 PRD.md:435-436 / src/engine/annotate.ts:35-40）。 */
export function isFakeSeerClaimThought(role: string, claim: Claim | undefined): boolean {
  return role === 'wolf' && claim?.role === 'seer' && (claim.checks?.length ?? 0) >= 1;
}

/** 判定一次推理是否构成「反水查杀 / 同伴互咬」（对齐 src/engine/annotate.ts:43-59，排除自指）。 */
export function isWolfAccusesWolfThought(
  seat: number,
  role: string,
  claim: Claim | undefined,
  wolfSeats: ReadonlySet<number>,
): boolean {
  if (role !== 'wolf' || claim === undefined) return false;
  return (
    (claim.accuses ?? []).some(
      (item) => item.target !== seat && item.as === 'wolf' && wolfSeats.has(item.target),
    ) ||
    (claim.checks ?? []).some(
      (item) => item.target !== seat && item.result === 'wolf' && wolfSeats.has(item.target),
    )
  );
}

/** 识别某条时间线的关键高光标签（悍跳 / 反水查杀 / 自曝）。 */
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
  const thought = pairThoughtForEntry(entry, snapshot.thoughts, snapshot.timeline);
  if (seatInfo === undefined || thought === null) return null;

  const wolfSeats = new Set(snapshot.seats.filter((s) => s.role === 'wolf').map((s) => s.seat));
  if (isWolfAccusesWolfThought(speech.seat, seatInfo.role, thought.claim, wolfSeats)) {
    return { label: '反水查杀', tone: 'wolf' };
  }
  if (isFakeSeerClaimThought(seatInfo.role, thought.claim)) {
    return { label: TERMS.fakeSeerClaim.label, tone: 'gold' };
  }
  return null;
}

/**
 * 为某条时间线匹配同席位 AI 推理（AI-5）：发言严格限定 `kind === 'speech'` 且向后对齐（`thought.seq >= entry.seq`），
 * 绝不把投票/夜间推理错配给发言，也不跨越同席位的下一条发言。
 */
export function pairThoughtForEntry(
  entry: TimelineEntry,
  thoughts: readonly ThoughtEntry[],
  timeline?: readonly TimelineEntry[],
): ThoughtEntry | null {
  const speech = extractSpeechSpeaker(entry);
  if (speech === null) return thoughts.find((thought) => thought.seq === entry.seq) ?? null;

  let nextSpeechSeq = Number.POSITIVE_INFINITY;
  if (timeline !== undefined) {
    for (const candidate of timeline) {
      if (candidate.seq <= entry.seq) continue;
      if (extractSpeechSpeaker(candidate)?.seat === speech.seat) {
        nextSpeechSeq = candidate.seq;
        break;
      }
    }
  }

  let best: ThoughtEntry | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const thought of thoughts) {
    if (thought.kind !== 'speech' || thought.seat !== speech.seat) continue;
    const delta = thought.seq - entry.seq;
    if (delta >= 0 && delta <= 4 && thought.seq < nextSpeechSeq && delta < bestDelta) {
      best = thought;
      bestDelta = delta;
    }
  }
  return best;
}

/** 为某条 AI 推理匹配同轮公开发言正文（仅 `kind === 'speech'` 参与匹配）。 */
export function speechForThought(
  thought: ThoughtEntry,
  timeline: readonly TimelineEntry[],
): string | null {
  if (thought.kind !== 'speech') return null;
  let bestText: string | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const entry of timeline) {
    const delta = thought.seq - entry.seq;
    if (delta < 0 || delta > 4) continue;
    const info = extractSpeechSpeaker(entry);
    if (info !== null && info.seat === thought.seat && delta < bestDelta) {
      bestText = info.speechText;
      bestDelta = delta;
    }
  }
  return bestText;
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

  // 1. 假跳演技：严格对齐权威定义（wolf 声称 seer 并给出至少一条查验）
  for (const thought of snapshot.thoughts) {
    const info = seatMap.get(thought.seat);
    if (info !== undefined && isFakeSeerClaimThought(info.role, thought.claim)) {
      add({
        seat: thought.seat,
        badge: `${TERMS.fakeSeerClaim.label}演技`,
        detail: `假跳${ROLE_LABELS.seer}带节奏`,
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

  // 5. 最大票王：单轮公开计票得票最高者
  if (badges.length < 4) {
    let top: VoteBarItem | null = null;
    for (const entry of snapshot.timeline) {
      for (const row of parseVoteSummary(entry.text) ?? []) {
        if (top === null || row.weightValue > top.weightValue) top = row;
      }
    }
    if (top !== null && top.weightValue >= 2) {
      add({
        seat: top.target,
        badge: '最大票王',
        detail: `单轮最高获 ${top.weightText} 票`,
        tone: 'gold',
      });
    }
  }

  // 6. 胜方幸存 MVP（兜底保证每局至少有高光徽章）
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
