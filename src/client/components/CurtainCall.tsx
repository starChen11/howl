import type { Role } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { deriveHighlights } from '../replay-helpers';
import { CharacterAvatar } from './CharacterAvatar';
import { RoleArtSvg } from './RoleArtSvg';

/**
 * 终局 9 人翻牌谢幕板（RFC-034 §2.1 / AC-1）。
 *
 * - 展示阵营胜负徽章、9 位角色翻牌揭晓（真实身份、人格标签、存活/出局文字印章）与本局高光勋章；
 * - 遵守 `prefers-reduced-motion`（CSS 全局降效无阻塞）；
 * - 提供「进入完整复盘」与「再来一局」双入口。
 */
export function CurtainCall({
  snapshot,
  characters,
  restarting = false,
  onEnterReplay,
  onRestart,
}: {
  snapshot: ReplaySnapshot;
  characters: CharacterAssignment;
  restarting?: boolean;
  onEnterReplay: () => void;
  onRestart: () => void;
}) {
  const highlights = deriveHighlights(snapshot);
  const highlightBySeat = new Map(highlights.map((item) => [item.seat, item]));
  const winnerTitle = snapshot.result === 'wolf' ? `${ROLE_LABELS.wolf}阵营胜利` : '好人阵营胜利';

  return (
    <section className={`curtain curtain--${snapshot.result}`} aria-label="终局翻牌谢幕">
      <header className="curtain__banner">
        <span className="curtain__eyebrow">CURTAIN CALL · 终局揭晓</span>
        <h2 className="curtain__winner">{winnerTitle}</h2>
        <p className="curtain__condition">{snapshot.winCondition}</p>
      </header>

      {highlights.length === 0 ? null : (
        <ul className="curtain__highlights" aria-label="本局高光勋章">
          {highlights.map((item) => {
            const profile = characterForSeat(characters, item.seat);
            return (
              <li
                key={`${item.seat}-${item.badge}`}
                className={`curtain__medal curtain__medal--${item.tone}`}
                data-char={profile.id}
              >
                <span className="curtain__medal-tag">★ {item.badge}</span>
                <strong>
                  {item.seat}号 · {profile.name}
                </strong>
                <span className="curtain__medal-detail">{item.detail}</span>
              </li>
            );
          })}
        </ul>
      )}

      <ul className="curtain__grid" aria-label="全员真实身份翻牌">
        {snapshot.seats.map((seat, index) => {
          const profile = characterForSeat(characters, seat.seat);
          const faction =
            seat.role === 'wolf' ? 'wolf' : seat.role === 'villager' ? 'villager' : 'god';
          const medal = highlightBySeat.get(seat.seat);
          return (
            <li
              key={seat.seat}
              className={`curtain__card curtain__card--${faction}${
                seat.alive ? '' : ' curtain__card--dead'
              }`}
              data-char={profile.id}
              data-seat={seat.seat}
              style={{ animationDelay: `${index * 45}ms` }}
            >
              <div className="curtain__card-top">
                <CharacterAvatar
                  seat={seat.seat}
                  character={profile}
                  size="md"
                  dead={!seat.alive}
                />
                <span className="curtain__card-emblem">
                  <RoleArtSvg role={seat.role as Role} />
                </span>
              </div>
              <p className="curtain__card-name">
                <strong>{seat.seat}号</strong>
                <span aria-hidden="true"> · </span>
                <span>{profile.name}</span>
              </p>
              <p className="curtain__card-role">{seat.roleLabel}</p>
              <div className="curtain__card-tags">
                {seat.personaLabel === null ? null : (
                  <span className="curtain__tag curtain__tag--persona">{seat.personaLabel}</span>
                )}
                <span
                  className={`curtain__tag${
                    seat.alive ? ' curtain__tag--alive' : ' curtain__tag--dead'
                  }`}
                >
                  {seat.alive ? '存活' : '已出局'}
                </span>
                {medal === undefined ? null : (
                  <span className="curtain__tag curtain__tag--medal">★ {medal.badge}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="curtain__actions">
        <button type="button" className="button button--primary" onClick={onEnterReplay}>
          进入完整复盘
        </button>
        <button type="button" className="button" onClick={onRestart} disabled={restarting}>
          {restarting ? '正在开新局…' : '再来一局'}
        </button>
      </div>
    </section>
  );
}
