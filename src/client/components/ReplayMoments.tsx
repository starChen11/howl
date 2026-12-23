import { entryLabel, type keyMoments } from '../replay-evidence';

export function ReplayMoments({
  items,
  activeSeq,
  select,
}: {
  items: ReturnType<typeof keyMoments>['items'];
  activeSeq: number;
  select: (seq: number, button: HTMLButtonElement) => void;
}) {
  if (!items.length) return null;
  return (
    <nav className="replay-moments" aria-label="关键时刻">
      <h2>关键时刻</h2>
      <div className="replay-moments__items">
        {items.map(({ entry, label }) => (
          <button
            type="button"
            className="replay-moments__item"
            key={entry.seq}
            aria-pressed={entry.seq === activeSeq}
            onClick={(event) => select(entry.seq, event.currentTarget)}
          >
            <strong>
              {label}
              {entry.evidence?.kind === 'exile' ? ' · ' + entry.evidence.seat + ' 号' : ''}
            </strong>
            <small>{entryLabel(entry)}</small>
          </button>
        ))}
      </div>
    </nav>
  );
}
