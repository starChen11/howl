import { causeLabel, dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthSeat, TruthView } from '@shared/truth';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 真相视图分阵营内容面板（RFC-013 / RFC-033 §2.5 / AC-11）。
 *
 * 按狼阵营 / 神职 / 好人基础席分栏展示萌系头像、座位号与昵称、真实身份及夜间行动线；
 * 仅在玩家已出局且无待决定动作时于 `TruthModal` 中渲染（SEC-6）。
 */
export function TruthViewPanel({
  truthData,
  characters,
}: {
  truthData: TruthView;
  characters?: CharacterAssignment;
}) {
  const wolfSeats = truthData.seats.filter((seat) => seat.role === 'wolf');
  const godSeats = truthData.seats.filter(
    (seat) => seat.role === 'seer' || seat.role === 'witch' || seat.role === 'hunter',
  );
  const villagerSeats = truthData.seats.filter((seat) => seat.role === 'villager');

  const groups: { id: string; title: string; seats: TruthSeat[] }[] = [
    { id: 'wolves', title: `${ROLE_LABELS.wolf}阵营`, seats: wolfSeats },
    { id: 'gods', title: '神职阵营', seats: godSeats },
    { id: 'villagers', title: `${ROLE_LABELS.villager}阵营`, seats: villagerSeats },
  ].filter((group) => group.seats.length > 0);

  return (
    <section className="truth" aria-label="真相详情">
      <div className="truth__groups">
        {groups.map((group) => (
          <div key={group.id} className={`truth__group truth__group--${group.id}`}>
            <h3>{group.title}</h3>
            <ul className="truth__seat-list">
              {group.seats.map((seat) => {
                const character = characterForSeat(characters, seat.seat);
                return (
                  <li key={seat.seat} className="truth__seat-item" data-char={character.id}>
                    <CharacterAvatar
                      seat={seat.seat}
                      character={character}
                      size="xs"
                      dead={!seat.alive}
                    />
                    <div className="truth__seat-body">
                      <span className="truth__seat-line">
                        {seat.seat} 号：{seat.roleLabel}
                        {seat.alive ? '' : '（已出局）'}
                        {seat.actions.length > 0 ? `：${seat.actions.join('；')}` : ''}
                      </span>
                      <span className="truth__seat-nick">{character.name}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="truth__meta-grid">
        <div className="truth__block">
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
        </div>
        <div className="truth__block">
          <h3>出局</h3>
          <ul>
            {truthData.deaths.length === 0 ? <li>还没有人出局。</li> : null}
            {truthData.deaths.map((death, index) => (
              <li key={`${death.seat}-${index}`}>
                {death.seat} 号（
                {dayLabel(
                  death.day,
                  death.night || death.cause === 'wolf' || death.cause === 'poison'
                    ? 'NIGHT'
                    : 'DAY',
                )}
                ，{causeLabel(death.cause)}）
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(truthData.speechRecords ?? []).length === 0 ? null : (
        <div className="truth__block">
          <h3>系统代发与存疑记录</h3>
          <ul>
            {(truthData.speechRecords ?? []).map((record) => {
              const source = record.source === 'system' ? '系统代发' : '来源存疑';
              const kind = record.kind === 'sheriff-speech' ? '竞选发言轮次' : '遗言轮次';
              return (
                <li key={`${record.seq}-${record.source}`}>
                  {`${source}（${record.seat} 号，第 ${record.day} 天，${kind}）：${record.text}`}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {(truthData.degraded ?? []).length === 0 ? null : (
        <div className="truth__block">
          <h3>系统补位</h3>
          <ul>
            {(truthData.degraded ?? []).map((entry, index) => (
              <li key={`${entry.seat}-${entry.day}-${index}`}>
                {entry.seat} 号（第 {entry.day} 天）：本轮模型未给出可用结果，已用系统默认动作补齐
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
