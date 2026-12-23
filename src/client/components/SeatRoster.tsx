import type { EventEnvelope } from '@shared/events';
import { TERMS } from '@shared/terms';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { seatStatus, type PresentedSeat } from '../board-presentation';
import { useSeatFollow } from '../use-seat-follow';
import { CharacterAvatar } from './CharacterAvatar';

/** 席位条两端的星盘。与头像分层，缩窄时只让出装饰。 */
function SkyArc({ moon = false }: { moon?: boolean }) {
  return (
    <svg
      className={moon ? 'roster-sky' : 'roster-sky roster-sky--east'}
      viewBox="0 0 116 128"
      fill="currentColor"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth=".8">
        <circle cx="75" cy="54" r="71" />
        <circle cx="75" cy="54" r="63" />
        <circle cx="75" cy="54" r="59" strokeDasharray="1 6.72" strokeWidth="3" />
        <path d="M2 50Q6 103 117 114M24 129Q8 50 53-2M1 92L73 57" />
        <path d="M17 65l-5 9 8 4 4-8zM22 26l8 6 8-9-6-6z" />
      </g>
      {moon ? (
        <path d="M64 37a19 19 0 1 0 20 28 17 17 0 0 1-20-28Z" />
      ) : (
        <path d="M68 32l4 19 16 3-16 3-4 19-4-19-16-3 16-3Z" />
      )}
      <path d="M35 70l2 8 6 1-6 1-2 8-2-8-6-1 6-1zM85 23l2 6 4 1-4 1-2 6-2-6-4-1 4-1zM74 47l1 4 4 1-4 1-1 4-1-4-4-1 4-1z" />
      <circle cx="7" cy="30" r="2" />
      <circle cx="53" cy="93" r="2" />
      <circle cx="38" cy="41" r="1.5" />
    </svg>
  );
}

function SheriffStar() {
  return (
    <svg className="seat-card__crown" aria-hidden="true" viewBox="0 0 36 36">
      <path
        fill="#e3a955"
        stroke="#773619"
        strokeLinejoin="round"
        strokeWidth="1.6"
        d="M18 1 24 8 34 9 30 18 34 28 24 28 18 35 12 28 2 28 6 18 2 9 12 8Z"
      />
      <circle cx="18" cy="18" r="12.3" fill="#fff0ae" stroke="#bb7432" />
      <circle cx="18" cy="18" r="10.4" fill="#ffdf8c" stroke="#d38e43" />
      <path d="M18 10l2.5 5 5.5.8-4 4 1 5.5-5-2.6-5 2.6 1-5.5-4-4 5.5-.8Z" fill="#873f22" />
    </svg>
  );
}

function exposedSeats(events: readonly EventEnvelope[]) {
  const result = new Set<number>();
  for (const { type, payload, visibleTo } of events) {
    if (
      type === 'SELF_EXPOSE' &&
      visibleTo === 'public' &&
      payload &&
      typeof payload === 'object' &&
      'seat' in payload &&
      typeof payload.seat === 'number'
    )
      result.add(payload.seat);
  }
  return result;
}

/** 延用公开席位投影。播报者优先，无公开发言人时不跟随思考气泡。 */
export function SeatRoster({
  seats,
  characters,
  publicEvents = [],
  thinkingSeat = null,
}: {
  seats: PresentedSeat[];
  characters: CharacterAssignment;
  publicEvents?: readonly EventEnvelope[];
  thinkingSeat?: number | null;
}) {
  const speakingSeat = seats.find((seat) => seat.speaking)?.seat ?? null;
  const { strip, handlers, paused, resume } = useSeatFollow(speakingSeat);
  const exposed = exposedSeats(publicEvents);

  return (
    <section className="seat-roster" aria-label="9人席位阵">
      <SkyArc moon />
      <SkyArc />
      <ul
        className="seat-roster__list"
        ref={strip}
        {...handlers}
        data-paused={paused || undefined}
        aria-label={handlers.tabIndex === 0 ? '九人席位，可用左右方向键翻看' : undefined}
      >
        {seats.map((seat) => {
          const character = characterForSeat(characters, seat.seat);
          const thinking = thinkingSeat === seat.seat && seat.alive && !seat.cue;
          const status = seatStatus(seat);
          const election = seat.withdrawn
            ? '已退水'
            : seat.candidate
              ? '警上'
              : seat.voter
                ? '警下'
                : null;
          const exposure = exposed.has(seat.seat) ? TERMS.selfExpose.label : null;
          const tags = [seat.sheriff ? '警长 · 1.5 票' : null, election, exposure].filter(Boolean);
          const classes = [
            'seat-card',
            seat.alive
              ? seat.hasSpoken
                ? 'seat-card--spoken'
                : 'seat-card--alive'
              : 'seat-card--dead',
            seat.speaking && 'seat-card--speaking',
            seat.isSelf && 'seat-card--self',
            thinking && 'seat-card--thinking',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <li
              key={seat.seat}
              className={classes}
              data-seat={seat.seat}
              data-char={character.id}
              data-cue={seat.cue}
              aria-label={`${seat.seat} 号 ${character.name}：${status}${
                tags.length === 0 ? '' : `（${tags.join('，')}）`
              }${seat.isSelf ? '（你）' : ''}${thinking ? '，思考中' : ''}`}
            >
              <div className="seat-card__top">
                <CharacterAvatar
                  seat={seat.seat}
                  character={character}
                  size="sm"
                  speaking={seat.speaking}
                  dead={!seat.alive}
                />
                {seat.sheriff ? <SheriffStar /> : null}
                {seat.isSelf ? <span className="seat-card__you">你</span> : null}
                {seat.speaking ? (
                  <span className="seat-card__wave" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : null}
                {thinking ? <span className="seat-card__thinking">思考中</span> : null}
              </div>
              <div className="seat-card__meta">
                <span className="seat-card__name">
                  <strong className="seat-card__num">{seat.seat}号</strong>
                  <span className="seat-card__nick">{character.name}</span>
                </span>
                <div className="seat-card__line">
                  <span className="seat-card__status">{status}</span>
                  {seat.sheriff ? (
                    <span className="seat-card__badge--sheriff">
                      警长<span> · 1.5 票</span>
                    </span>
                  ) : null}
                  {election && <span className="seat-card__tag">{election}</span>}
                  {exposure && <span className="seat-card__tag">{exposure}</span>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {paused && (
        <button type="button" className="seat-roster__resume" onClick={resume}>
          回到当前
        </button>
      )}
    </section>
  );
}
