import type { ReplaySnapshot } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

// 推断转场顺序时不借用任一处标记为真人的席位。该核对字段只在读取时存在。
export type ArchivedReplay = ReplaySnapshot & { recordPlayerSeat: number };

// 只有动作、换相、上一席理由、夜间结算这四个相邻序号可以解释用药行后的间隔。
// 这里只判断该序号是否已有归属，不把理由绑定到下一席，也不从理由正文推断行动。
export function previousNightReason(snapshot: ArchivedReplay, index: number, seat: number) {
  const { timeline, thoughts, degraded, seats, playerSeat } = snapshot;
  const entry = timeline[index],
    resolve = timeline[index + 1],
    action = timeline[index - 1];
  if (
    !entry ||
    !resolve ||
    !action ||
    entry.phase !== 'NIGHT_WITCH' ||
    entry.text !== '进入用药' ||
    resolve.phase !== 'NIGHT_RESOLVE' ||
    resolve.text !== '进入夜间结算' ||
    action.day !== entry.day ||
    entry.day !== resolve.day ||
    action.seq + 1 !== entry.seq ||
    resolve.seq !== entry.seq + 2 ||
    action.speechSource ||
    action.degradation ||
    action.evidence
  )
    return false;
  const seq = entry.seq + 1;
  const matches = thoughts.filter((t) => t.seq === seq);
  const t = matches[0];
  if (
    !t ||
    matches.length !== 1 ||
    t.seat === seat ||
    t.seat === playerSeat ||
    t.seat === snapshot.recordPlayerSeat ||
    t.kind !== 'night-action' ||
    degraded.includes(seq) ||
    timeline.some((row) => row.seq === seq)
  )
    return false;
  const actors = seats.filter((s) => s.seat === t.seat);
  const role = actors[0]?.role;
  if (actors.length !== 1) return false;
  if (action.phase === 'NIGHT_SEER') {
    const check = /^查验 ([1-9]) 号：(.+)$/.exec(action.text);
    return (
      role === 'seer' &&
      !!check &&
      (check[2] === ROLE_LABELS.wolf || check[2] === '好人') &&
      t.chose === '选择 ' + check[1] + ' 号'
    );
  }
  if (role !== 'wolf' || (action.phase !== 'NIGHT_WOLVES' && action.phase !== 'NIGHT_WOLF_RUNOFF'))
    return false;
  // 狼队的最终刀口不一定是最后一席的选择，核对该席本轮实际投票。
  const tallyIndex = /^狼队袭击 [1-9] 号$/.test(action.text) ? index - 2 : index - 1;
  const tally = timeline[tallyIndex],
    cast = timeline[tallyIndex - 1];
  if (
    !tally ||
    !cast ||
    tally.day !== entry.day ||
    cast.day !== entry.day ||
    tally.phase !== action.phase ||
    cast.phase !== action.phase ||
    cast.seq + 1 !== tally.seq ||
    tally.seq !== entry.seq - (index - tallyIndex) ||
    !tally.text.startsWith('狼队票型：')
  )
    return false;
  const target = t.chose === '弃权' ? '弃权' : /^选择 ([1-9]) 号$/.exec(t.chose)?.[1];
  if (!target) return false;
  const ballot =
    t.seat + ' 号' + (target === '弃权' ? '弃权' : '投 ' + target + ' 号') + '（狼队）';
  return (
    (cast.text === ballot || cast.text === ballot + '·已确认') &&
    tally.text
      .slice('狼队票型：'.length)
      .split('、')
      .includes(t.seat + '→' + target)
  );
}
