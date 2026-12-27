import { degradationDetailText, degradationSummaryText } from '@shared/degradation';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import type { GameRecord } from '../store/game-registry';
import { hasValidOrder } from './fallback';
import { timelineFromEvents } from './timeline';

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

/** 事件已释放时，只认唯一、双向的代发索引。旧文本和席号都不能为原话作证。 */
function archivedTimeline(snapshot: ReplaySnapshot): TimelineEntry[] {
  const faults = new Set(snapshot.degraded);
  const rows: Partial<Record<number, TimelineEntry | null>> = {};
  const pointers: Partial<Record<number, number | null>> = {};
  for (const entry of snapshot.timeline) {
    rows[entry.seq] = rows[entry.seq] === undefined ? entry : null;
    const target = entry.degradation?.speechSeq;
    if (target !== undefined) pointers[target] = pointers[target] === undefined ? entry.seq : null;
  }
  function matches(seq: number, issue: number) {
    const row = rows[seq];
    const problem = rows[issue]?.degradation;
    return (
      seq < issue &&
      faults.has(issue) &&
      !faults.has(seq) &&
      row?.speechSource === 'system' &&
      row.degradedSeq === issue &&
      pointers[seq] === issue &&
      problem?.action === 'speech' &&
      problem.source === 'system' &&
      problem.speechSeq === seq
    );
  }
  return snapshot.timeline.map((entry) => {
    const { seq, speechSource, degradedSeq } = entry;
    if (faults.has(seq) || entry.degradation !== undefined) {
      const row = { seq, day: entry.day, phase: entry.phase };
      if (!entry.degradation) return { ...row, text: '本轮降级（动作未知），原因未知，来源存疑' };
      const d = { ...entry.degradation };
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
    if (speechSource === undefined && entry.evidence?.kind !== 'speech') return entry;
    if (rows[seq] === null || speechSource === undefined || speechSource === 'uncertain')
      return uncertain(entry);
    if (pointers[seq] !== undefined || degradedSeq !== undefined) {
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
  snapshot.timeline = archivedTimeline(snapshot);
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
