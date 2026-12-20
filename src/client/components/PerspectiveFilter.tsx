import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 视角筛选（RFC-014 §2.4 / RFC-034 AC-4）。
 *
 * 选中某个 AI 后，只展示「它当时知道什么」——数据来自把事件截断到指定 `seq` 后
 * 重新投影；选中态通过 `[aria-pressed="true"]` 清晰高亮。
 */
export function PerspectiveFilter({
  seats,
  selected,
  characters,
  onSelect,
}: {
  seats: { seat: number; roleLabel: string }[];
  selected: number | null;
  characters?: CharacterAssignment;
  onSelect: (seat: number | null) => void;
}) {
  return (
    <section className="perspective" aria-label="视角筛选">
      <h2>视角</h2>
      <div className="perspective__buttons" role="group" aria-label="选择席位视角">
        <button
          type="button"
          className={`button${selected === null ? ' button--selected' : ''}`}
          aria-pressed={selected === null}
          onClick={() => onSelect(null)}
        >
          全部
        </button>
        {seats.map((seat) => {
          const profile =
            characters === undefined ? undefined : characterForSeat(characters, seat.seat);
          return (
            <button
              key={seat.seat}
              type="button"
              className={`button perspective__seat-btn${selected === seat.seat ? ' button--selected' : ''}`}
              aria-pressed={selected === seat.seat}
              aria-label={`视角 ${seat.seat}号`}
              onClick={() => onSelect(seat.seat)}
            >
              {profile === undefined ? null : (
                <CharacterAvatar seat={seat.seat} character={profile} size="xs" />
              )}
              <span>{seat.seat}号</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
