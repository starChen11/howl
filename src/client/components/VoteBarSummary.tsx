import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { VoteBarItem } from '../replay-helpers';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 复盘聚合票型可视化条形图（RFC-034 §2.2 / AC-16 折算票与原始票直观呈现）。
 */
export function VoteBarSummary({
  items,
  characters,
  ariaLabel = '本轮票型汇总',
}: {
  items: readonly VoteBarItem[];
  characters?: CharacterAssignment;
  ariaLabel?: string;
}) {
  if (items.length === 0) return null;
  const maxWeight = Math.max(...items.map((item) => item.weightValue), 1);

  return (
    <div className="vote-bars" role="group" aria-label={ariaLabel}>
      {items.map((item) => {
        const pct = Math.max(8, Math.round((item.weightValue / maxWeight) * 100));
        const profile = characterForSeat(characters, item.target);
        const showRaw = item.rawVotes !== item.weightValue;
        return (
          <div key={item.target} className="vote-bars__row" data-char={profile.id}>
            <span className="vote-bars__label">
              {characters === undefined ? null : (
                <CharacterAvatar seat={item.target} character={profile} size="xs" />
              )}
              <strong>{item.target}号</strong>
              {characters === undefined ? null : (
                <span className="vote-bars__nick">{profile.name}</span>
              )}
            </span>
            <span className="vote-bars__track" aria-hidden="true">
              <span className="vote-bars__fill" style={{ width: `${pct}%` }} />
            </span>
            <span className="vote-bars__count">
              {item.weightText} 票{showRaw ? `（原始 ${item.rawVotes}）` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}
