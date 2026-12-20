import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { SeatView } from '../game-state';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 席位与发言顺序（RFC-012 §2.3 / RFC-022 §7 / RFC-033 升级带萌系头像与昵称）。
 *
 * 三项状态都要能看出来：当前发言者、未发言者、已出局者。**不只用颜色**——
 * 每个状态都带文字（AC-14）。警长 / 警上 / 警下同样用文字标出。
 */
export function SeatGrid({
  seats,
  characters,
  onSelect,
}: {
  seats: SeatView[];
  characters?: CharacterAssignment;
  onSelect?: (seat: number) => void;
}) {
  return (
    <section className="seats" aria-label="席位">
      <h2>席位</h2>
      <ul className="seats__list">
        {seats.map((seat) => {
          const character =
            characters === undefined ? undefined : characterForSeat(characters, seat.seat);
          const status = seat.speaking
            ? seat.alive
              ? '正在发言'
              : '发表遗言'
            : seat.hasSpoken
              ? '已发言'
              : !seat.alive
                ? '已出局'
                : '未发言';

          const tags = [
            seat.sheriff === true ? '警长' : null,
            seat.withdrawn === true ? '已退水' : seat.candidate === true ? '警上' : null,
            seat.voter === true ? '警下' : null,
          ].filter((tag): tag is string => tag !== null);

          return (
            <li
              key={seat.seat}
              className={`seat seat--${seat.speaking ? 'speaking' : !seat.alive ? 'dead' : 'alive'}`}
              data-char={character?.id}
            >
              <button
                type="button"
                className="seat__button"
                aria-pressed={seat.speaking}
                aria-label={`${seat.seat} 号：${status}${
                  tags.length === 0 ? '' : `（${tags.join('，')}）`
                }${seat.isSelf ? '（你）' : ''}`}
                onClick={() => onSelect?.(seat.seat)}
                disabled={onSelect === undefined}
              >
                {character === undefined ? null : (
                  <CharacterAvatar
                    seat={seat.seat}
                    character={character}
                    size="xs"
                    speaking={seat.speaking}
                    dead={!seat.alive}
                  />
                )}
                <span className="seat__number">{seat.seat}</span>
                {character === undefined ? null : (
                  <span className="seat__nick">{character.name}</span>
                )}
                <span className="seat__status">{status}</span>
                {seat.sheriff === true ? <span className="seat__badge">警长 · 1.5 票</span> : null}
                {seat.withdrawn === true ? (
                  <span className="seat__tag">已退水</span>
                ) : seat.candidate === true ? (
                  <span className="seat__tag">警上</span>
                ) : null}
                {seat.voter === true ? <span className="seat__tag">警下</span> : null}
                {seat.isSelf ? <span className="seat__you">你</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
