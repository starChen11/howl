import {
  degradationActionForPhase,
  degradationDetailText,
  degradationSummaryText,
  degradationReasonLabel,
  isPublicSpeechPhase,
} from '@shared/degradation';
import { originalSpeech, type ReplaySnapshot, type TimelineEntry } from '@shared/replay';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { ROLE_LABELS } from '@shared/terms';
import type { GameRecord } from '../store/game-registry';
import { hasValidOrder } from './fallback';
import { type ArchivedReplay, previousNightReason } from './legacy-default';
import { timelineFromEvents } from './timeline';
import { buildThoughts } from './snapshot';

function uncertain(entry: TimelineEntry): TimelineEntry {
  const row: TimelineEntry = { ...entry, speechSource: 'uncertain' };
  delete row.evidence;
  delete row.degradedSeq;
  if (
    !row.text.startsWith('来源存疑 · ') &&
    !(entry.speechSource === 'uncertain' && row.text.includes('（来源存疑）'))
  )
    row.text = '来源存疑 · ' + row.text;
  return row;
}

// 定序行只写起点和方向。以最近一次授徽、移交或撕徽核对执行者，不拿起点席位作证。
function sheriffAt(timeline: TimelineEntry[], index: number) {
  for (let i = index - 1; i >= 0; i--) {
    const row = timeline[i];
    if (!row || row.degradation || row.speechSource) continue;
    const elected = /^([1-9]) 号当选警长（放逐票 1\.5 票）$/.exec(row.text);
    if (elected) return Number(elected[1]);
    const transfer = /^[1-9] 号把警徽移交给 ([1-9]) 号$/.exec(row.text);
    if (transfer) return Number(transfer[1]);
    if (/^[1-9] 号撕毁警徽$/.test(row.text)) return;
  }
}

// 旧日志的最后一席可能在唱票、公布结果甚至入夜后才写故障。
// 仅穿过连续的结算或转场，核实同一席位的原动作。转场后的普通选择不回填。
function priorDefault(snapshot: ArchivedReplay, index: number, seat: number) {
  const { timeline, seats, degraded } = snapshot;
  const issue = timeline[index],
    previous = timeline[index - 1];
  if (
    !issue ||
    !previous ||
    previous.seq + 1 !== issue.seq ||
    !/^(?:进入|对局结束：)/.test(previous.text)
  )
    return issue;
  for (let i = index - 1; i >= 0; i--) {
    const row = timeline[i],
      next = timeline[i + 1];
    if (!row || !next || row.seq >= next.seq || row.speechSource || row.degradation) return;
    const night = next.phase === 'NIGHT_WOLF_CHAT' && next.day === row.day + 1;
    if (next.day !== row.day && !night) return;
    if (next.seq !== row.seq + (night ? 2 : 1) && !previousNightReason(snapshot, i, seat)) return;
    // 不用药不会写用药结果。先确认已进入结算，否则当前故障可能属于上一阶段。
    if (
      row.phase === 'NIGHT_WITCH' &&
      next.phase === 'NIGHT_RESOLVE' &&
      next.text === '进入夜间结算'
    ) {
      if (!seats.some((s) => s.seat === seat && s.role === 'witch')) return;
      if (row.text === '进入用药') return row;
      // 连续超时，入口后可夹着上一席在换相后补写的故障，但不能跳过一条普通操作。
      const start = timeline[i - 1];
      const other =
        /^([1-9]) 号(?:操作|投票)降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐$/.exec(
          row.text,
        );
      if (
        other &&
        Number(other[1]) !== seat &&
        degraded.includes(row.seq) &&
        start?.phase === row.phase &&
        start.day === row.day &&
        start.seq + 1 === row.seq &&
        start.text === '进入用药'
      )
        return start;
      return;
    }
    if (
      row.phase === 'DAY_SHERIFF_ORDER' &&
      /^警长选择从 [1-9] 号开始，(?:逆|顺)时针发言$/.test(row.text)
    )
      return next.phase === 'DAY_SPEECH' && sheriffAt(timeline, i) === seat ? row : undefined;
    if (row.phase === 'DAY_SHERIFF_SIGNUP' && row.text === '警长竞选开始') continue;
    // 不能越过另一位有独立行动的角色，例如不用药后不能回借上一阶段的查验。
    if (
      i < index - 1 &&
      row.text.startsWith('进入') &&
      degradationActionForPhase(row.phase) !== 'unknown'
    )
      return;
    if (row.evidence?.kind === 'ballot')
      return row.evidence.votes.some((v) => v.seat === seat) ? row : undefined;
    if (/^(?:狼队|警长)票型：/.test(row.text))
      return row.text.includes(seat + '→') ? row : undefined;
    if (/^[1-9] 号(?:选择不上警|留在警上|撕毁警徽)$/.test(row.text))
      return row.text.startsWith(seat + ' 号') ? row : undefined;
    if (row.text === ROLE_LABELS.hunter + '没有开枪' || /^(?:查验 |毒药 → |解药 → )/.test(row.text))
      return row;
    if (
      !/^(?:进入|对局结束：|(?:首夜|放逐)遗言开始：|第 [0-9]+ 天，|警长竞选失败：|警上候选人：|没有人上警|狼队袭击 |[1-9] 号(?:当选警长|出局（))/.test(
        row.text,
      )
    )
      return;
  }
}

// 旧快照没有结构化故障字段。只解读旧渲染器的固定外壳，不回传诊断文字，
// 也不从席号和同文推导出代发关联。
function legacyFault(entry: TimelineEntry, snapshot: ArchivedReplay, index: number) {
  const { text } = entry;
  const parts =
    /^([1-9]) 号(发言|投票|操作)降级：模型超时或调用失败，(?:系统已用短句替代（替代发言：([\s\S]+)）|系统已按该阶段合法默认动作补齐)$/.exec(
      text,
    );
  if (!parts) return { text: '本轮降级（动作未知），原因未知，来源存疑' };
  const short = parts[3];
  // 旧版首轮狼票使用“操作”标题，其他票用“投票”。只认完整的默认动作提示。
  // 没有确切阶段、短句代发和标题冲突都不能当作确定的一次投票或操作。
  // 旧版把夜聊标题写成“发言”。只有完整的默认操作外壳、狼队席位和本阶段同时匹配才恢复。
  const chat =
    !short &&
    parts[2] === '发言' &&
    entry.phase === 'NIGHT_WOLF_CHAT' &&
    snapshot.seats.some((s) => s.seat === Number(parts[1]) && s.role === 'wolf');
  const moment = short ? undefined : chat ? entry : priorDefault(snapshot, index, Number(parts[1]));
  const phase = moment?.phase;
  const kind = degradationActionForPhase(phase);
  const label = chat ? '发言' : kind === 'vote' && phase !== 'NIGHT_WOLVES' ? '投票' : '操作';
  const action =
    !short && parts[2] === label && (kind === 'action' || kind === 'vote') ? kind : 'unknown';
  const copy = {
    seat: Number(parts[1]),
    action,
    reason: 'unknown',
    ...(action === 'unknown' ? { source: 'uncertain' as const } : {}),
    ...(short?.trim() ? { fallbackText: short } : {}),
  } as const;
  return {
    ...(action !== 'unknown' && moment ? { day: moment.day, phase: moment.phase } : {}),
    text: degradationSummaryText(copy),
    degradation: {
      ...copy,
      reasonLabel: degradationReasonLabel(copy.reason),
      detail: degradationDetailText(copy),
    },
  };
}

function consistentPair(speech: TimelineEntry, issue: TimelineEntry) {
  const fault = issue.degradation;
  if (
    !fault ||
    speech.day !== issue.day ||
    speech.phase !== issue.phase ||
    !isPublicSpeechPhase(speech.phase) ||
    (fault.phase !== undefined && fault.phase !== speech.phase)
  )
    return false;
  const title =
    speech.phase === 'DAY_LAST_WORDS'
      ? '遗言'
      : speech.phase === 'DAY_SHERIFF_SPEECH' || speech.phase === 'DAY_SHERIFF_PK'
        ? '竞选发言'
        : '发言';
  const prefix = `系统代发（${fault.seat} 号本轮${title}，未收到本人表态）：`;
  if (!speech.text.startsWith(prefix)) return false;
  const body = speech.text.slice(prefix.length);
  return !!body.trim() && (fault.fallbackText === undefined || fault.fallbackText === body);
}

/** 事件已释放时，只认唯一、双向的代发索引。旧文本和席号都不能为原话作证。 */
function archivedTimeline(snapshot: ArchivedReplay): TimelineEntry[] {
  const faults = new Set(snapshot.degraded);
  const rows: Partial<Record<number, TimelineEntry | null>> = {};
  const pointers: Partial<Record<number, number | null>> = {};
  for (const entry of snapshot.timeline) {
    rows[entry.seq] = rows[entry.seq] === undefined ? entry : null;
    const target = entry.degradation?.speechSeq;
    if (target !== undefined) pointers[target] = pointers[target] === undefined ? entry.seq : null;
  }
  // 旧事件可能先记故障、后写短句。中间只允许有其他席位的故障，
  // 不能越过一次跳过或别的操作，也不能凭缺失的序号猜测。
  function oneDecision(seq: number, issue: number, seat: number) {
    if (seq < issue) return true;
    if (seq - issue > faults.size) return false;
    for (let n = issue + 1; n < seq; n++) {
      const row = rows[n];
      if (!faults.has(n) || !row?.degradation || row.degradation.seat === seat) return false;
    }
    return true;
  }
  function matches(seq: number, issue: number) {
    const row = rows[seq];
    const info = rows[issue];
    const problem = info?.degradation;
    return (
      faults.has(issue) &&
      !faults.has(seq) &&
      row?.speechSource === 'system' &&
      row.degradedSeq === issue &&
      pointers[seq] === issue &&
      problem?.action === 'speech' &&
      problem.source === 'system' &&
      oneDecision(seq, issue, problem.seat) &&
      problem.speechSeq === seq &&
      info !== null &&
      info !== undefined &&
      consistentPair(row, info)
    );
  }
  return snapshot.timeline.map((entry, index) => {
    const { seq, speechSource, degradedSeq } = entry;
    if (faults.has(seq) || entry.degradation !== undefined) {
      const row = { seq, day: entry.day, phase: entry.phase };
      if (!entry.degradation) return { ...row, ...legacyFault(entry, snapshot, index) };
      const d = { ...entry.degradation };
      // 首夜死讯已公布后，内部枪权仍叫夜间。故障可能等到定序、移交或发言时才落盘。
      // 只修正同日同一位角色的连续未开枪记录，兼容已经释放的结构化快照。
      if (
        entry.phase === 'NIGHT_HUNTER_SHOOT' &&
        d.phase === entry.phase &&
        d.action === 'action' &&
        d.source === undefined &&
        d.speechSeq === undefined &&
        snapshot.seats.some((s) => s.seat === d.seat && s.role === 'hunter')
      ) {
        const shot = priorDefault(snapshot, index, d.seat);
        if (
          shot?.phase === 'DAY_HUNTER_SHOOT' &&
          shot.day === row.day &&
          shot.text === ROLE_LABELS.hunter + '没有开枪'
        ) {
          row.phase = d.phase = 'DAY_HUNTER_SHOOT';
        }
      }
      if (
        (d.speechSeq !== undefined || d.source === 'system') &&
        (d.speechSeq === undefined || !matches(d.speechSeq, seq))
      ) {
        delete d.speechSeq;
        d.source = 'uncertain';
      }
      d.detail = degradationDetailText(d);
      return { ...row, text: degradationSummaryText(d), degradation: d };
    }
    if (speechSource === undefined && entry.evidence?.kind !== 'speech') {
      // 最早版本连 evidence 也没有。仅识别可能冒充个人发言的记录，保留原文。
      return /^[1-9] 号(?:发言|竞选发言|遗言)：/.test(entry.text) ? uncertain(entry) : entry;
    }
    if (
      rows[seq] === null ||
      speechSource === undefined ||
      speechSource === 'uncertain' ||
      (speechSource === 'speaker' && !originalSpeech(entry))
    )
      return uncertain(entry);
    if (speechSource === 'system' || pointers[seq] !== undefined || degradedSeq !== undefined) {
      if (degradedSeq === undefined || !matches(seq, degradedSeq)) return uncertain(entry);
    }
    return entry;
  });
}

/** 读取和释放前走同一条路径，释放后不会因丢失原事件而失去已经核实的归属。 */
export function replayForRead(
  record: Pick<GameRecord, 'gameId' | 'snapshot' | 'events' | 'playerSeat'>,
): ReplaySnapshot | undefined {
  const parsed = ReplaySnapshotSchema.safeParse(record.snapshot);
  if (!parsed.success || parsed.data.gameId !== record.gameId) return undefined;
  // 已经由 Zod 校验并去掉额外字段；旧记录可省略可选属性。
  const snapshot = parsed.data as ReplaySnapshot;
  const { events } = record;
  if (
    events[0]?.gameId === record.gameId &&
    events[0].type === 'GAME_STARTED' &&
    events.some((e) => e.type === 'GAME_ENDED') &&
    hasValidOrder(events)
  ) {
    snapshot.timeline = timelineFromEvents(events, record.playerSeat);
    snapshot.thoughts = buildThoughts(events);
    snapshot.degraded = events.filter((e) => e.type === 'DEGRADED').map((e) => e.seq);
  } else {
    // 兼容解析会丢弃损坏的指针和非代发行的指针。若没有原事件可复核，
    // 不能把被丢弃的矛盾当成「从未有过降级引用」。只读原始引用，不回传原始字段。
    const archived = record.snapshot as { timeline: readonly { degradedSeq?: unknown }[] };
    snapshot.timeline = snapshot.timeline.map((row, index) => {
      const pointer = archived.timeline[index]?.degradedSeq;
      return pointer !== undefined &&
        pointer !== row.degradedSeq &&
        (row.speechSource !== undefined || row.evidence?.kind === 'speech')
        ? uncertain(row)
        : row;
    });
  }
  // 先保留两处席位核对旧档，传给复盘和拷问的身份则始终来自本局记录。
  snapshot.timeline = archivedTimeline({ ...snapshot, recordPlayerSeat: record.playerSeat });
  snapshot.playerSeat = record.playerSeat;
  return ReplaySnapshotSchema.parse(snapshot) as ReplaySnapshot;
}

/** 追加终局审计条目不能把赛后模型调用算回牌局，也不能因进程重启丢失计数。 */
export function keepFinishedUsage(record: GameRecord, rebuilt: ReplaySnapshot): ReplaySnapshot {
  const frozen = ReplaySnapshotSchema.safeParse(record.snapshot);
  if (frozen.success && frozen.data.gameId === record.gameId) {
    if (frozen.data.usage === undefined) delete rebuilt.usage;
    else rebuilt.usage = frozen.data.usage;
  }
  return rebuilt;
}
