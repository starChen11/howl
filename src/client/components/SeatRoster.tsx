import { useEffect, useRef } from 'react';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { SeatView } from '../game-state';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 主屏常驻 9 人萌系席位阵（RFC-033 §2.2 / AC-4 / 演进 RFC-012 AC-9）。
 *
 * - 桌面端（≥ 1024px）：顶部单排 9 卡片，一屏展示全部角色头像、座位号与昵称、存活/出局文字、
 *   警长皇冠（1.5 票）、警上/警下/退水、本人标记、发言光环与思考气泡；
 * - 移动端（< 1024px）：紧凑单行横向可滑 9 头像条（高 ≤ 72px，整页无横滚），
 *   当前发言席位自动平滑滚动至视口中央。
 */
export function SeatRoster({
  seats,
  characters,
  thinkingSeat = null,
}: {
  seats: SeatView[];
  characters: CharacterAssignment;
  thinkingSeat?: number | null;
}) {
  const itemRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const speakingSeat = seats.find((seat) => seat.speaking)?.seat ?? null;

  useEffect(() => {
    if (speakingSeat === null) return;
    const node = itemRefs.current.get(speakingSeat);
    if (node === undefined) return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView?.({
      inline: 'center',
      block: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [speakingSeat]);

  return (
    <section className="seat-roster" aria-label="9人席位阵">
      <ul className="seat-roster__list">
        {seats.map((seat) => {
          const character = characterForSeat(characters, seat.seat);
          const thinking = thinkingSeat === seat.seat && seat.alive;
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
            seat.sheriff === true ? '警长 · 1.5 票' : null,
            seat.withdrawn === true ? '已退水' : seat.candidate === true ? '警上' : null,
            seat.voter === true ? '警下' : null,
          ].filter((tag): tag is string => tag !== null);

          const stateClass = seat.speaking
            ? 'seat-card--speaking'
            : !seat.alive
              ? 'seat-card--dead'
              : seat.hasSpoken
                ? 'seat-card--spoken'
                : 'seat-card--alive';

          return (
            <li
              key={seat.seat}
              ref={(node) => {
                if (node === null) itemRefs.current.delete(seat.seat);
                else itemRefs.current.set(seat.seat, node);
              }}
              className={`seat-card ${stateClass}${seat.isSelf ? ' seat-card--self' : ''}${
                thinking ? ' seat-card--thinking' : ''
              }`}
              data-seat={seat.seat}
              data-char={character.id}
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
                {seat.sheriff === true ? (
                  <span className="seat-card__crown" title="警长 · 1.5 票" aria-hidden="true">
                    ♛
                  </span>
                ) : null}
                {seat.isSelf ? <span className="seat-card__you">你</span> : null}
              </div>
              <div className="seat-card__meta">
                <span className="seat-card__name">
                  <strong className="seat-card__num">{seat.seat}号</strong>
                  <span className="seat-card__sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="seat-card__nick">{character.name}</span>
                </span>
                <span className="seat-card__status">
                  {seat.speaking ? (
                    <span className="seat-card__wave" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null}
                  {status}
                </span>
                <span className="seat-card__badges">
                  {seat.sheriff === true ? (
                    <span className="seat-card__badge seat-card__badge--sheriff">
                      警长 · 1.5 票
                    </span>
                  ) : null}
                  {seat.withdrawn === true ? (
                    <span className="seat-card__tag">已退水</span>
                  ) : seat.candidate === true ? (
                    <span className="seat-card__tag">警上</span>
                  ) : null}
                  {seat.voter === true ? <span className="seat-card__tag">警下</span> : null}
                  {thinking ? <span className="seat-card__thinking">💭 思考中…</span> : null}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
