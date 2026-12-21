import { dayLabel } from '@shared/phase-labels';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';

import type { CharacterAssignment } from '../characters/roster';
import { isBallot, tallyOf } from '../replay-evidence';
import { detectMilestoneTag } from '../replay-helpers';
import { VoteBarSummary } from './VoteBarSummary';

/**
 * 复盘聚合时间线（RFC-014 §2.2 / RFC-034 §2.2）。
 *
 * 按 `seq` 升序渲染；严格保持 `RFC-014` AC-10 不变锁：
 * 每条 `[data-replay-seq]` 的文本与数量绝不随外部视角筛选而变化。
 */
export function Timeline({
  entries,
  degraded,
  highlightSeq,
  selectedSeq,
  onSelectEntry,
  characters,
  snapshot,
}: {
  entries: TimelineEntry[];
  degraded?: number[];
  highlightSeq?: number | null;
  selectedSeq?: number | null;
  onSelectEntry?: (seq: number) => void;
  characters?: CharacterAssignment;
  snapshot?: ReplaySnapshot;
}) {
  const degradedSet = new Set(degraded ?? []);

  return (
    <section className="replay-timeline" aria-label="复盘时间线">
      <h2>时间线</h2>
      <ol className="replay-timeline__list">
        {entries.map((entry) => {
          const milestone = snapshot === undefined ? null : detectMilestoneTag(entry, snapshot);
          const voteBars = characters && isBallot(entry) ? tallyOf(entry.evidence) : null;
          const isSelected = selectedSeq === entry.seq;
          const isHighlight = entry.seq === highlightSeq;
          return (
            <li
              key={entry.seq}
              className={`replay-timeline__item${
                isHighlight ? ' replay-timeline__item--highlight' : ''
              }${isSelected ? ' replay-timeline__item--selected' : ''}`}
              data-replay-seq={entry.seq}
            >
              <div className="replay-timeline__row">
                <span className="replay-timeline__day">
                  {entry.day === 0 ? '开局' : dayLabel(entry.day, entry.phase)}
                </span>
                {degradedSet.has(entry.seq) ? (
                  <span className="replay-timeline__degraded">降级</span>
                ) : null}
                {milestone === null ? null : (
                  <span
                    className={`replay-timeline__badge replay-timeline__badge--${milestone.tone}`}
                  >
                    {milestone.label}
                  </span>
                )}
                {onSelectEntry === undefined ? (
                  <span className="replay-timeline__text">{entry.text}</span>
                ) : (
                  <button
                    type="button"
                    className="replay-entry replay-timeline__text"
                    aria-pressed={isSelected}
                    onClick={() => onSelectEntry(entry.seq)}
                  >
                    {entry.text}
                  </button>
                )}
                {degradedSet.has(entry.seq) ? (
                  <details className="replay-timeline__explain">
                    <summary>为什么降级？</summary>
                    <p>
                      模型超时或调用失败。
                      {entry.text.includes('系统已用短句替代')
                        ? '系统用一句短话补位，这段话不能当作该角色的决策理由。'
                        : entry.text.includes('默认动作')
                          ? '系统按本阶段允许的默认动作继续对局。'
                          : '具体处理按原记录显示，缺少的细节无法核实。'}
                    </p>
                  </details>
                ) : null}
              </div>
              {voteBars === null ? null : (
                <VoteBarSummary
                  items={voteBars}
                  {...(characters === undefined ? {} : { characters })}
                />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
