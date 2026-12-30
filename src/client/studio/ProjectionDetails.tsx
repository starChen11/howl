import { CHARACTERS } from '@shared/characters';
import { isIntro } from '@shared/studio';
import { ROLE_LABELS } from '@shared/terms';
import type { Segment } from './media';

export function Transcript({ current }: { current: Segment }) {
  const actor = current.cast.find((a) => a.seat === current.scene.seat);
  return (
    <div className="film-transcript">
      <p>
        <strong>
          {actor ? actor.seat + ' 号 · ' + CHARACTERS[actor.character].name + '　' : ''}
          {current.scene.title}　
        </strong>
        {current.scene.text}
      </p>
      {!isIntro(current.scene) && (
        <details>
          <summary>当前视角的九人信息</summary>
          <ol>
            {current.cast.map((a) => (
              <li key={a.seat}>
                {a.seat} 号 · {CHARACTERS[a.character].name}　{a.role && ROLE_LABELS[a.role]}{' '}
                {a.model}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

/** 章节与跳转目标都只从本次视角已获准的镜头产生。查验和用药从本人的心声开始。 */
export function nightChapters(game: Segment[]) {
  const chapters = new Map<number, Map<string, number>>();
  for (const [i, { scene: s }] of game.entries()) {
    if (!s.night || s.cut || s.kind === 'opening' || s.kind === 'thought' || s.title === '入夜')
      continue;
    const entries = chapters.get(s.day) ?? new Map<string, number>();
    const previous = game[i - 1]?.scene;
    const withThought =
      previous?.kind === 'thought' &&
      previous.day === s.day &&
      previous.night &&
      (s.board?.kind === 'check' || s.board?.kind === 'potion'
        ? previous.seat === s.board.actor
        : !s.board && s.kind === 'event');
    if (!entries.has(s.title)) entries.set(s.title, withThought ? i - 1 : i);
    chapters.set(s.day, entries);
  }
  return [...chapters].map(([day, entries]) => ({ day, items: [...entries] }));
}

export function NightChapters({
  game,
  current,
  locked,
  jump,
}: {
  game: Segment[];
  current: Segment;
  locked: boolean;
  jump: (i: number) => void;
}) {
  const nights = nightChapters(game);
  const selected = nights.find((n) => n.day === current.scene.day) ?? nights.at(-1);
  if (!selected) return null;
  return (
    <div role="group" className="film-nights" aria-label="夜间行动">
      <strong>夜间行动</strong>
      {nights.map(({ day, items }) => (
        <button
          key={day}
          type="button"
          aria-pressed={day === selected.day}
          disabled={locked}
          onClick={() => {
            const first = items[0];
            if (first) jump(first[1]);
          }}
        >
          第 {day} 夜
        </button>
      ))}
      <div>
        {selected.items.map(([title, i]) => (
          <button type="button" key={title} disabled={locked} onClick={() => jump(i)}>
            {title}
          </button>
        ))}
      </div>
    </div>
  );
}
