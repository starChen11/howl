import {
  DEGRADATION_ACTIONS,
  degradationDetailText,
  normalizeDegradationReason,
  type DegradationAction,
  type SpeechSource,
} from '@shared/degradation';
import type { Claim } from '@shared/events';
import { dayLabel } from '@shared/phase-labels';
import type {
  ReplayDegradation,
  ReplaySeat,
  ReplaySnapshot,
  ThoughtEntry,
  TimelineEntry,
} from '@shared/replay';
import { ROLE_LABELS, TERMS } from '@shared/terms';

import {
  isBallot,
  isSpeech,
  matchingThought,
  recordedThought,
  sourceFor,
  tallyOf,
} from './replay-evidence';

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
  let latest: TimelineEntry | undefined;
  for (const entry of timeline) {
    if (entry.seq <= seq) latest = entry;
    else break;
  }
  if (latest === undefined) return '时间未知';
  return latest.day === 0 ? '开局' : dayLabel(latest.day, latest.phase);
}

const DEGRADATION_ACTION_SET: ReadonlySet<string> = new Set(DEGRADATION_ACTIONS);

function safeDegradationAction(value: unknown): DegradationAction {
  return typeof value === 'string' && DEGRADATION_ACTION_SET.has(value)
    ? (value as DegradationAction)
    : 'unknown';
}

function safeDegradationSource(
  value: unknown,
): Extract<SpeechSource, 'system' | 'uncertain'> | undefined {
  return value === 'system' || value === 'uncertain' ? value : undefined;
}

/** 仅可信的自主发言允许进入原话署名与动机配对，绝不按文本或席位名判定来源。 */
export function isTrustedSpeechEntry(entry: TimelineEntry): boolean {
  return entry.speechSource !== 'system' && entry.speechSource !== 'uncertain';
}

/**
 * 依据结构化降级字段生成与主文一致的面向玩家白话展开说明（RFC-014 AC-7 / AC-20）。
 *
 * 始终经白名单归一化原因与动作，绝不透传原始错误码、阶段枚举或未核实的原发言序号。
 */
export function formatDegradationExplain(degradation: ReplayDegradation): string {
  const action = safeDegradationAction(degradation.action);
  const reason = normalizeDegradationReason(degradation.reason);
  const source = safeDegradationSource(degradation.source);
  const fallbackText =
    typeof degradation.fallbackText === 'string' &&
    degradation.fallbackText.trim().length > 0 &&
    (action === 'speech' || (action === 'unknown' && source === 'uncertain'))
      ? degradation.fallbackText
      : undefined;
  const detail = degradationDetailText({
    seat: degradation.seat,
    action,
    reason,
    ...(source === undefined ? {} : { source }),
    ...(fallbackText === undefined ? {} : { fallbackText }),
  });
  const speechSeq =
    action === 'speech' &&
    source === 'system' &&
    typeof degradation.speechSeq === 'number' &&
    Number.isInteger(degradation.speechSeq) &&
    degradation.speechSeq > 0
      ? degradation.speechSeq
      : undefined;
  return speechSeq === undefined ? detail : `${detail}关联原发言 #${speechSeq}。`;
}

/** 复盘的文字可能是玩家引用的公告。仅已核实的自主发言提供署名。 */
export function extractSpeechSpeaker(entry: TimelineEntry) {
  if (!isTrustedSpeechEntry(entry) || !isSpeech(entry)) return null;
  return { seat: entry.evidence.seat, speechText: entry.evidence.text };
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
  const thought = isSpeech(entry)
    ? recordedThought(snapshot, entry, entry.evidence.thoughtSeq)
    : null;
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

export function pairThoughtForEntry(
  entry: TimelineEntry,
  thoughts: readonly ThoughtEntry[],
  timeline: readonly TimelineEntry[] = [entry],
): ThoughtEntry | null {
  return isTrustedSpeechEntry(entry) && isSpeech(entry)
    ? matchingThought(entry, entry.evidence.thoughtSeq, thoughts, timeline)
    : null;
}

export function speechForThought(
  thought: ThoughtEntry,
  timeline: readonly TimelineEntry[],
): string | null {
  const source = sourceFor(thought, timeline);
  return source && isTrustedSpeechEntry(source) && isSpeech(source) ? source.evidence.text : null;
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
      if (!isBallot(entry)) continue;
      for (const row of tallyOf(entry.evidence) ?? []) {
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
