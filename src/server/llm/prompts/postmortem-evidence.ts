import { ROLE_LABELS } from '@shared/terms';
import { dayLabel } from '@shared/phase-labels';
import { type Phase, SEAT_IDS, type SeatId } from '@shared/domain';
import {
  SPEECH_EXITS,
  type ReplaySnapshot,
  type TimelineEntry,
  type ThoughtEntry,
  type ReplayVote,
} from '@shared/replay';
import { formatHalfVotes, halfVotesForVoter } from '@shared/votes';

// 复盘的展示文案可能含代发原句或故障详情。只允许固定格式的结算事实通过，
// 发言与放逐票单独按结构化证据重建。纯转场、空夜聊和准备不占摘要。
const facts = [
  new RegExp(
    `^(?:狼队袭击 [1-9] 号|查验 [1-9] 号：(${ROLE_LABELS.wolf}|好人)|(?:解药|毒药) → [1-9] 号)$`,
  ),
  /^[1-9] 号出局（(?:被狼刀|被毒|被放逐|被枪杀|自曝出局)）$/,
  new RegExp(`^(?:${ROLE_LABELS.hunter}(?:带走 [1-9] 号|没有开枪)|[1-9] 号自曝)$`),
  /^[1-9] 号(?:弃权发言|放弃遗言|跳过竞选发言|上警|选择不上警|退水|留在警上|撕毁警徽|当选警长（放逐票 1\.5 票）)$/,
  /^[1-9] 号把警徽移交给 [1-9] 号$/,
  /^(?:警上候选人：[1-9](?:、[1-9])* 号|没有人上警，本局无警长)$/,
  /^(?:狼队|警长)票型：[1-9]→(?:[1-9]|弃权)(?:、[1-9]→(?:[1-9]|弃权))*(?:；平票（[1-9](?:、[1-9])*）(?:→ 重投)?)?$/,
  /^第 \d+ 天，(?:平安夜|[1-9](?:、[1-9])* 号出局)$/,
];

const validSeat = (n: number): n is SeatId => SEAT_IDS.some((id) => id === n);

function speechPhase(phase: string) {
  return Object.hasOwn(SPEECH_EXITS, phase);
}

// 发言、理由和赛后问答可含玩家输入。转义换行，保留原话，避免拼成独立的系统记录。
export function quote(value: string): string {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

function uniqueBySeq<T extends { seq: number }>(values: readonly T[]) {
  const found: Partial<Record<number, T | null>> = {};
  for (const value of values) {
    if (Number.isSafeInteger(value.seq) && value.seq > 0)
      found[value.seq] = found[value.seq] === undefined ? value : null;
  }
  return found;
}

function original(row: TimelineEntry) {
  const e = row.evidence;
  if (
    row.speechSource !== 'speaker' ||
    row.degradedSeq !== undefined ||
    e?.kind !== 'speech' ||
    !validSeat(e.seat) ||
    !e.text.trim() ||
    !speechPhase(row.phase)
  )
    return;
  // 清洗后仍要求原序号处的席位和正文相符；不按相同的句子去另一席或另一轮找作者。
  const title =
    row.phase === 'DAY_LAST_WORDS'
      ? '遗言'
      : row.phase === 'DAY_SHERIFF_SPEECH' || row.phase === 'DAY_SHERIFF_PK'
        ? '竞选发言'
        : '发言';
  if (row.text !== e.seat + ' 号' + title + '：' + e.text) return;
  return e;
}

function followsDecision(
  row: TimelineEntry,
  thought: ThoughtEntry,
  timeline: readonly TimelineEntry[],
) {
  const start = Math.min(row.seq, thought.seq);
  const end = Math.max(row.seq, thought.seq);
  const middle = timeline.filter((t) => t.seq > start && t.seq < end);
  if (thought.kind === 'speech') {
    if (thought.seq <= row.seq) return false;
    if (!middle.length) return true;
    const exit = middle[0];
    const phases: readonly string[] | undefined = SPEECH_EXITS[row.phase as Phase];
    return (
      middle.length === 1 &&
      exit !== undefined &&
      phases?.includes(exit.phase) &&
      !exit.evidence &&
      exit.text.startsWith('进入') &&
      exit.day === row.day + (exit.phase === 'NIGHT_WOLF_CHAT' ? 1 : 0)
    );
  }
  if (thought.seq < row.seq) {
    const prev = timeline.filter((t) => t.seq < thought.seq).at(-1);
    if (prev && (prev.day !== row.day || prev.phase !== row.phase || prev.evidence)) return false;
    return middle.every(
      (t) => t.day === row.day && t.phase === row.phase && !t.evidence && !t.speechSource,
    );
  }
  if (!middle.length) return true;
  // 最后一票可能在唱票和结算转场完成后才附上动机。
  const first = middle[0];
  if (!first || first.evidence || !first.text.startsWith('进入')) return false;
  if (first.phase === 'NIGHT_WOLF_CHAT') return first.day === row.day + 1 && middle.length === 1;
  if (first.phase === 'DAY_PK_SPEECH')
    return row.phase === 'DAY_VOTE' && first.day === row.day && middle.length === 1;
  return (
    first.phase === 'DAY_LYNCH' &&
    middle.every(
      (t) =>
        t.day === row.day &&
        ['DAY_LYNCH', 'DAY_LAST_WORDS', 'FINISHED'].includes(t.phase) &&
        !t.speechSource &&
        (!t.evidence || t.evidence.kind === 'exile' || t.evidence.kind === 'end'),
    )
  );
}

function links(snapshot: ReplaySnapshot, timeline: TimelineEntry[]) {
  const reasons = uniqueBySeq(snapshot.thoughts);
  const occupied = new Set([...snapshot.degraded, ...timeline.map((t) => t.seq)]);
  const referenced: Partial<Record<number, number>> = {};
  for (const { evidence } of timeline) {
    const refs =
      evidence?.kind === 'speech' ? [evidence] : evidence?.kind === 'ballot' ? evidence.votes : [];
    for (const { thoughtSeq } of refs)
      if (thoughtSeq !== undefined) referenced[thoughtSeq] = (referenced[thoughtSeq] ?? 0) + 1;
  }
  return (row: TimelineEntry, seat: number, seq?: number, vote?: ReplayVote) => {
    if (!seq || seat === snapshot.playerSeat || occupied.has(seq) || referenced[seq] !== 1)
      return '';
    const thought = reasons[seq];
    if (
      !thought ||
      !thought.reason.trim() ||
      thought.seat !== seat ||
      thought.kind !== (vote ? 'vote' : 'speech')
    )
      return '';
    if (
      vote &&
      thought.chose !== (vote.target === 'abstain' ? '弃权' : '投 ' + vote.target + ' 号')
    )
      return '';
    return followsDecision(row, thought, timeline)
      ? '（本人当时的理由 ' + quote(thought.reason) + '）'
      : '';
  };
}

function ballotText(
  row: TimelineEntry,
  timeline: TimelineEntry[],
  reason: ReturnType<typeof links>,
) {
  const proof = row.evidence;
  if (proof?.kind !== 'ballot' || !['DAY_VOTE', 'DAY_VOTE_RUNOFF'].includes(row.phase)) return;
  const { votes, sheriffSeat } = proof;
  if (
    !votes.length ||
    new Set(votes.map((v) => v.seat)).size !== votes.length ||
    votes.some((v) => !validSeat(v.seat) || (v.target !== 'abstain' && !validSeat(v.target)))
  )
    return;
  const weighted =
    sheriffSeat !== undefined &&
    (sheriffSeat === null || validSeat(sheriffSeat)) &&
    votes.every((v) => validSeat(v.seat) && v.halfVotes === halfVotesForVoter(v.seat, sheriffSeat));
  const parts = votes.map((v) => {
    const label = v.seat + ' 号' + (v.target === 'abstain' ? '弃权' : '投 ' + v.target + ' 号');
    const count =
      weighted && v.halfVotes !== undefined ? '（' + formatHalfVotes(v.halfVotes) + ' 票）' : '';
    const fault = timeline.some(
      (t) =>
        t.day === row.day &&
        t.degradation?.action === 'vote' &&
        t.degradation.seat === v.seat &&
        (t.degradation.phase ?? t.phase) === row.phase,
    );
    return (
      label +
      count +
      (fault ? '（系统补票，不代表个人主张）' : reason(row, v.seat, v.thoughtSeq, v))
    );
  });
  return '放逐票型 ' + parts.join('，');
}

/** 行动失败的公告可能晚于结算。只核对这一天、这一阶段与对应席位。 */
function defaultAction(row: TimelineEntry, timeline: readonly TimelineEntry[]) {
  const bySeat = /^([1-9]) 号(?:选择不上警|上警|退水|留在警上|把警徽移交给|撕毁警徽)/.exec(
    row.text,
  );
  const single =
    row.text.startsWith(ROLE_LABELS.hunter) || /^(?:查验 |解药 → |毒药 → )/.test(row.text);
  if (!bySeat && !single) return false;
  return timeline.some((e) => {
    const fault = e.degradation;
    return (
      fault?.action === 'action' &&
      e.day === row.day &&
      (fault.phase ?? e.phase) === row.phase &&
      (!bySeat || fault.seat === Number(bySeat[1]))
    );
  });
}

export function postmortemFacts(snapshot: ReplaySnapshot) {
  const timeline = [...snapshot.timeline].sort((a, b) => a.seq - b.seq);
  const entries = uniqueBySeq(timeline);
  const reason = links(snapshot, timeline);
  const faults = new Set(snapshot.degraded);
  const cited = new Set(timeline.map((t) => t.degradation?.speechSeq));
  const lines: string[] = [];
  for (const row of timeline) {
    if (entries[row.seq] !== row || row.day < 1 || row.degradation || faults.has(row.seq)) continue;
    const when = dayLabel(row.day, row.phase) + ' #' + row.seq + ' ';
    if (
      row.speechSource !== undefined ||
      row.evidence?.kind === 'speech' ||
      row.degradedSeq !== undefined ||
      cited.has(row.seq)
    ) {
      const speech = original(row);
      if (!speech || cited.has(row.seq)) lines.push(when + '该轮已结束，没有可用表态');
      else
        lines.push(
          when +
            speech.seat +
            ' 号原话 ' +
            quote(speech.text) +
            reason(row, speech.seat, speech.thoughtSeq),
        );
      continue;
    }
    if (row.evidence?.kind === 'ballot') {
      const text = ballotText(row, timeline, reason);
      if (text) lines.push(when + text);
      continue;
    }
    if (!facts.some((re) => re.test(row.text))) continue;
    let extra = defaultAction(row, timeline) ? '（系统默认操作，不代表本人选择）' : '';
    if (/^(?:狼队|警长)票型：/.test(row.text)) {
      const seats = timeline.flatMap((t) =>
        t.day === row.day &&
        t.degradation?.action === 'vote' &&
        (t.degradation.phase ?? t.phase) === row.phase &&
        validSeat(t.degradation.seat)
          ? [t.degradation.seat]
          : [],
      );
      if (seats.length)
        extra = '（' + [...new Set(seats)].join('、') + ' 号由系统补票，不代表个人主张）';
    }
    lines.push(when + row.text + extra);
  }
  return lines.join('\n') || '没有可核实的对局记录';
}
