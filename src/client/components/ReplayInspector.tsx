import type { ProjectedContext } from '@shared/project';
import type { ThoughtEntry } from '@shared/replay';
import { formatPerspectiveEvent, isTrustedSpeechEntry, whenLabel } from '../replay-helpers';
import { entryLabel, focusOf, isSpeech, recordedThought, sourceFor } from '../replay-evidence';
import { ReplayFocus, type ReplayFocusProps } from './ReplayFocus';
import { PerspectiveFilter } from './PerspectiveFilter';
import { ThoughtCompareCard } from './ThoughtCompareCard';

/**
 * 复盘右栏：「嘴上发言 vs 内心 OS」双气泡对照与节点视角追踪（RFC-034 §2.2 / AC-2 / AC-4 / AI-5）。
 */
export function ReplayInspector({
  snapshot,
  characters,
  selectedSeat,
  selectedEntry,
  initial,
  onFollow,
  onBack,
  backLabel,
  perspectiveError,
  thoughts,
  perspective,
  hidePerspective = false,
  hideThoughts = false,
  onSelectSeat,
  onJumpSeq,
}: {
  selectedSeat: number | null;
  perspectiveError: string | null;
  thoughts: readonly ThoughtEntry[];
  perspective: { seat: number; seq: number; view: ProjectedContext } | null;
  /** 当「视角」抽屉打开时临时隐藏内联视角区块，避免与抽屉内重复挂载。 */
  hidePerspective?: boolean;
  /** 当「推理」抽屉打开时临时隐藏内联推理列表，避免与抽屉内重复挂载。 */
  hideThoughts?: boolean;
  onSelectSeat: (seat: number | null) => void;
  onJumpSeq: (seq: number) => void;
} & ReplayFocusProps) {
  const focus = focusOf(snapshot, selectedEntry, initial);
  const listed = thoughts.filter((t) => t !== focus.thought);
  return (
    <section className="replay-inspector" aria-label="发言与内心 OS 对照">
      <ReplayFocus
        {...{ snapshot, characters, selectedEntry, initial, onFollow, onBack, backLabel, focus }}
      />
      {hidePerspective ? null : (
        <>
          <PerspectiveFilter
            seats={snapshot.seats}
            selected={selectedSeat}
            characters={characters}
            onSelect={onSelectSeat}
          />

          {perspectiveError ? <p className="replay-focus__note">{perspectiveError}</p> : null}
          {perspective === null ? null : (
            <section className="replay-perspective-box" aria-label="席位视角">
              <h3>
                {perspective.seat} 号在节点 #{perspective.seq} 当时知道什么
              </h3>
              <ul className="replay-perspective-box__list">
                {perspective.view.publicEvents
                  .filter((event) => event.seq <= perspective.seq)
                  .map((event) => (
                    <li key={`pub-${event.seq}`}>公开：{formatPerspectiveEvent(event)}</li>
                  ))}
                {perspective.view.privateEvents
                  .filter((event) => event.seq <= perspective.seq)
                  .map((event) => (
                    <li key={`priv-${event.seq}`} className="replay-perspective-box__private">
                      私有：{formatPerspectiveEvent(event)}
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </>
      )}

      {hideThoughts ? null : (
        <div className="replay-inspector__list">
          <h2 className="replay-inspector__heading">
            嘴上发言 vs 内心 OS{selectedSeat === null ? '（全员）' : `（${selectedSeat} 号）`}
          </h2>
          {listed.length === 0 ? (
            <p className="replay-inspector__empty">
              {thoughts.length
                ? '所选发言的动机已在上方展示。'
                : '当前筛选范围内没有记录到 AI 推理。'}
            </p>
          ) : (
            listed.map((thought, index) => {
              const seatInfo = snapshot.seats.find((item) => item.seat === thought.seat);
              const source = sourceFor(thought, snapshot.timeline);
              const linked =
                source &&
                isTrustedSpeechEntry(source) &&
                recordedThought(snapshot, source, thought.seq) === thought
                  ? source
                  : undefined;
              return (
                <div
                  key={`${thought.seq}-${thought.seat}-${index}`}
                  className="replay-inspector__card-wrap"
                >
                  <ThoughtCompareCard
                    seat={thought.seat}
                    seatInfo={seatInfo}
                    when={linked ? entryLabel(linked) : whenLabel(thought.seq, snapshot.timeline)}
                    publicSpeech={linked && isSpeech(linked) ? linked.evidence.text : null}
                    thought={thought}
                    characters={characters}
                  />
                  {linked ? (
                    <button
                      type="button"
                      className="button replay-inspector__jump"
                      onClick={() => onJumpSeq(linked.seq)}
                    >
                      定位到节点 #{linked.seq}
                    </button>
                  ) : (
                    <span className="replay-focus__note">
                      # {thought.seq} · 无对应的原话或放逐票
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
