import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';

import type { CharacterAssignment } from '../characters/roster';
import {
  extractSpeechSpeaker,
  formatPerspectiveEvent,
  pairThoughtForEntry,
  whenLabel,
} from '../replay-helpers';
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
  activeSeq,
  thoughts,
  perspective,
  hidePerspective = false,
  hideThoughts = false,
  onSelectSeat,
  onJumpSeq,
}: {
  snapshot: ReplaySnapshot;
  characters: CharacterAssignment;
  selectedSeat: number | null;
  selectedEntry: TimelineEntry | undefined;
  activeSeq: number;
  thoughts: readonly ThoughtEntry[];
  perspective: { seat: number; seq: number; view: ProjectedContext } | null;
  /** 当「视角」抽屉打开时临时隐藏内联视角区块，避免与抽屉内重复挂载。 */
  hidePerspective?: boolean;
  /** 当「推理」抽屉打开时临时隐藏内联推理列表，避免与抽屉内重复挂载。 */
  hideThoughts?: boolean;
  onSelectSeat: (seat: number | null) => void;
  onJumpSeq: (seq: number) => void;
}) {
  const speechInfo = selectedEntry === undefined ? null : extractSpeechSpeaker(selectedEntry);
  const focalThought =
    selectedEntry === undefined ? null : pairThoughtForEntry(selectedEntry, snapshot.thoughts);
  const focalSeat = speechInfo?.seat ?? focalThought?.seat ?? selectedSeat;
  const focalSeatInfo =
    focalSeat === null ? undefined : snapshot.seats.find((item) => item.seat === focalSeat);

  // 为每条推理匹配同轮公开发言正文
  const speechForThought = (thought: ThoughtEntry): string | null => {
    const matched = snapshot.timeline.find((entry) => {
      const info = extractSpeechSpeaker(entry);
      return info !== null && info.seat === thought.seat && Math.abs(entry.seq - thought.seq) <= 6;
    });
    return matched === undefined ? null : (extractSpeechSpeaker(matched)?.speechText ?? null);
  };

  // 若当前选中节点的推理已出现在下方列表中，避免同一段 reason 渲染两遍
  const focalAlreadyInList =
    focalThought !== null &&
    thoughts.some((item) => item.seq === focalThought.seq && item.seat === focalThought.seat);

  return (
    <section className="replay-inspector" aria-label="发言与内心 OS 对照">
      {hidePerspective ? null : (
        <>
          <PerspectiveFilter
            seats={snapshot.seats}
            selected={selectedSeat}
            characters={characters}
            onSelect={onSelectSeat}
          />

          {perspective === null ? null : (
            <section className="replay-perspective-box" aria-label="席位视角">
              <h3>
                {perspective.seat} 号在节点 #{perspective.seq} 当时知道什么
              </h3>
              <ul className="replay-perspective-box__list">
                {perspective.view.publicEvents.map((event) => (
                  <li key={`pub-${event.seq}`}>公开：{formatPerspectiveEvent(event)}</li>
                ))}
                {perspective.view.privateEvents.map((event) => (
                  <li key={`priv-${event.seq}`} className="replay-perspective-box__private">
                    私有：{formatPerspectiveEvent(event)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {hideThoughts ||
      selectedEntry === undefined ||
      focalSeat === null ||
      focalAlreadyInList ? null : (
        <div className="replay-inspector__focal">
          <h2 className="replay-inspector__heading">
            当前节点对照（#{activeSeq} · {whenLabel(activeSeq, snapshot.timeline)}）
          </h2>
          <ThoughtCompareCard
            seat={focalSeat}
            seatInfo={focalSeatInfo}
            when={whenLabel(selectedEntry.seq, snapshot.timeline)}
            publicSpeech={speechInfo?.speechText ?? selectedEntry.text}
            thought={focalThought}
            characters={characters}
          />
        </div>
      )}

      {hideThoughts ? null : (
        <div className="replay-inspector__list">
          <h2 className="replay-inspector__heading">
            嘴上发言 vs 内心 OS{selectedSeat === null ? '（全员）' : `（${selectedSeat} 号）`}
          </h2>
          {thoughts.length === 0 ? (
            <p className="replay-inspector__empty">当前筛选范围内没有记录到 AI 推理。</p>
          ) : (
            thoughts.map((thought) => {
              const seatInfo = snapshot.seats.find((item) => item.seat === thought.seat);
              const isFocal =
                focalThought !== null &&
                focalThought.seq === thought.seq &&
                focalThought.seat === thought.seat;
              return (
                <div
                  key={`${thought.seq}-${thought.seat}`}
                  className={`replay-inspector__card-wrap${
                    isFocal ? ' replay-inspector__card-wrap--active' : ''
                  }`}
                >
                  <ThoughtCompareCard
                    seat={thought.seat}
                    seatInfo={seatInfo}
                    when={whenLabel(thought.seq, snapshot.timeline)}
                    publicSpeech={speechForThought(thought)}
                    thought={thought}
                    characters={characters}
                  />
                  <button
                    type="button"
                    className="button replay-inspector__jump"
                    onClick={() => onJumpSeq(thought.seq)}
                  >
                    定位到节点 #{thought.seq}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
