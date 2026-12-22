import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

export type BallotKind = 'VOTE' | 'SHERIFF_VOTE';
export interface BallotReceipt {
  seq: number;
  target: SeatId | 'abstain';
}

export function isSeat(value: unknown): value is SeatId {
  return SEAT_IDS.some((seat) => seat === value);
}

function startsRound(event: EventEnvelope, type: BallotKind) {
  return (
    event.type === 'DAY_STARTED' ||
    (type === 'VOTE'
      ? event.type === 'VOTE_REVEALED'
      : event.type === 'SHERIFF_ELECTION_STARTED' || event.type === 'SHERIFF_VOTE_REVEALED')
  );
}

function cast(event: EventEnvelope, type: BallotKind, seat: number): BallotReceipt | undefined {
  if (event.type !== (type === 'VOTE' ? 'VOTE_CAST' : 'SHERIFF_VOTE_CAST')) return;
  const data = event.payload;
  if (
    !data ||
    typeof data !== 'object' ||
    !('seat' in data) ||
    data.seat !== seat ||
    !('target' in data)
  )
    return;
  const { target } = data;
  if (target === 'abstain' || (isSeat(target) && target !== seat))
    return { seq: event.seq, target };
}

/** 旧视图的两个可见列表可能交错。尤其是自曝后没有唱票，要以开日重新划界。 */
export function projectedReceipt(
  ctx: ProjectedContext,
  type: BallotKind,
  gameId?: string,
  version = Infinity,
) {
  let boundary = 0;
  let latest: BallotReceipt | undefined;
  const seat = ctx.self.seat;
  for (const event of [...ctx.publicEvents, ...ctx.privateEvents]) {
    if (gameId !== undefined && event.gameId !== gameId) continue;
    if (!Number.isSafeInteger(event.seq) || event.seq > version) continue;
    if (startsRound(event, type)) boundary = Math.max(boundary, event.seq);
    if (event.seq <= (latest?.seq ?? 0)) continue;
    if (
      event.visibleTo !== 'self:' + seat &&
      !(gameId === undefined && event.visibleTo === undefined)
    )
      continue;
    latest = cast(event, type, seat) ?? latest;
  }
  return latest && latest.seq > boundary ? latest : undefined;
}

/** 动作响应包含整局可见事件。排除旧票、跨轮票和引擎拒绝，不把原始拒绝内容外显。 */
export function ballotResult(
  gameId: string,
  type: BallotKind,
  seat: number,
  expected: number,
  body: { version?: number; events?: EventEnvelope[] } | null,
) {
  const version = body?.version;
  const unresolved = {
    ok: false as const,
    uncertain: true,
    error: { message: '尚未确认投票结果，正在核对。' },
  };
  if (version === undefined || !Number.isSafeInteger(version)) return unresolved;
  let receipt: BallotReceipt | undefined;
  let reveal = Infinity;
  for (const event of Array.isArray(body?.events) ? body.events : []) {
    if (
      event?.gameId !== gameId ||
      !Number.isSafeInteger(event.seq) ||
      event.seq <= expected ||
      event.seq > version
    )
      continue;
    // 本人是最后一票时，动作响应还会带同轮唱票。用序号区分同批结算和新一轮。
    if (startsRound(event, type)) {
      const publicResult = type === 'VOTE' ? 'VOTE_REVEALED' : 'SHERIFF_VOTE_REVEALED';
      if (event.type !== publicResult || event.visibleTo !== 'public' || reveal !== Infinity)
        return { ...unresolved, version };
      reveal = event.seq;
      continue;
    }
    if (event.visibleTo !== 'self:' + seat) continue;
    if (
      event.type === 'REJECTED' &&
      (event.payload as { actionType?: unknown } | null)?.actionType === type
    ) {
      return { ok: false as const, version, error: { message: '投票未生效，请查看最新牌局。' } };
    }
    const vote = cast(event, type, seat);
    if (!vote) continue;
    if (receipt) return { ...unresolved, version };
    receipt = vote;
  }
  return receipt && receipt.seq < reveal
    ? { ok: true as const, version, receipt }
    : { ...unresolved, version };
}
