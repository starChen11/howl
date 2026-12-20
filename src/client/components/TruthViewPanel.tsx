import { causeLabel, dayLabel } from '@shared/phase-labels';
import type { TruthView } from '@shared/truth';

/**
 * 真相视图面板（RFC-013；RFC-032 按 STYLE-6 从 App.tsx 拆出）。
 *
 * 仅在玩家已出局且无待决定动作时渲染（SEC-6）。
 */
export function TruthViewPanel({ truthData }: { truthData: TruthView }) {
  return (
    <section className="truth" aria-label="真相视图">
      <h2>真相视图</h2>
      <ul>
        {truthData.seats.map((seat) => (
          <li key={seat.seat}>
            {seat.seat} 号：{seat.roleLabel}
            {seat.alive ? '' : '（已出局）'}
            {seat.actions.length > 0 ? `：${seat.actions.join('；')}` : ''}
          </li>
        ))}
      </ul>
      <h3>狼队票型</h3>
      <ul>
        {truthData.wolfVotes.length === 0 ? <li>还没有狼队投票。</li> : null}
        {truthData.wolfVotes.map((round, index) => (
          <li key={`wolf-${round.day}-${index}`}>
            第 {round.day} 夜：
            {round.votes
              .map((vote) => `${vote.seat}→${vote.target === 'abstain' ? '弃权' : vote.target}`)
              .join('、')}
            {round.tied === undefined ? '' : `（平票：${round.tied.join('、')}）`}
          </li>
        ))}
      </ul>
      <h3>出局</h3>
      <ul>
        {truthData.deaths.length === 0 ? <li>还没有人出局。</li> : null}
        {truthData.deaths.map((death, index) => (
          <li key={`${death.seat}-${index}`}>
            {death.seat} 号（
            {dayLabel(
              death.day,
              death.cause === 'wolf' || death.cause === 'poison' ? 'NIGHT' : 'DAY',
            )}
            ，{causeLabel(death.cause)}）
          </li>
        ))}
      </ul>
      {(truthData.degraded ?? []).length === 0 ? null : (
        <>
          <h3>系统补位</h3>
          <ul>
            {(truthData.degraded ?? []).map((entry, index) => (
              <li key={`${entry.seat}-${entry.day}-${index}`}>
                {entry.seat} 号（第 {entry.day} 天）：本轮模型未给出可用结果，已用系统默认动作补齐
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
