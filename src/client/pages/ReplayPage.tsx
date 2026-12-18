import { useEffect, useMemo, useState } from 'react';

import type { ProjectedContext } from '@shared/project';

import { ROLE_LABELS } from '@shared/terms';
import type { ReplaySnapshot } from '@shared/replay';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import { dayLabel } from '@shared/phase-labels';

import { PerspectiveFilter } from '../components/PerspectiveFilter';
import { ThoughtCard } from '../components/ThoughtCard';
import { Timeline } from '../components/Timeline';
import { PostmortemPanel, type PostmortemEntry } from '../components/PostmortemPanel';
import type { PostmortemVoiceAudio } from '../components/postmortem-voice';
import { eventTypeLabel } from '../replay-labels';

type Panel = 'seats' | 'perspective' | 'timeline' | 'thoughts' | null;

export interface ReplayPageProps {
  snapshot: ReplaySnapshot;
  onRestart: () => void;
  restarting?: boolean;
  loadPerspective?: (
    seat: number,
    seq: number,
  ) => Promise<{ seat: number; seq: number; view: ProjectedContext } | null>;
  postmortem?: (body: PostmortemRequest) => Promise<PostmortemResponse>;
  playerSeat?: number;
  voiceEnabled?: boolean;
  voicePostmortemAudio?: PostmortemVoiceAudio;
}

function whenLabel(seq: number, timeline: ReplaySnapshot['timeline']): string {
  let latest = timeline[0];
  for (const entry of timeline) {
    if (entry.seq <= seq) latest = entry;
    else break;
  }
  if (latest === undefined) return '开局';
  return latest.day === 0 ? '开局' : dayLabel(latest.day, latest.phase);
}

/**
 * 复盘主视图：和局内一样以「消息记录 + 底部台词卡」为主。
 * 身份、时间线、推理等低频内容收进左上角按钮，按需弹窗展开。
 */
export function ReplayPage({
  snapshot,
  onRestart,
  restarting = false,
  loadPerspective,
  postmortem,
  playerSeat,
  voiceEnabled = false,
  voicePostmortemAudio,
}: ReplayPageProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const [postmortemStarted, setPostmortemStarted] = useState(false);
  const [postmortemVisible, setPostmortemVisible] = useState(false);
  const [postmortemEntries, setPostmortemEntries] = useState<PostmortemEntry[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [cursor, setCursor] = useState(() => Math.max(0, snapshot.timeline.length - 1));
  const [perspective, setPerspective] = useState<{
    seat: number;
    seq: number;
    view: ProjectedContext;
  } | null>(null);

  useEffect(() => {
    if (selected === null || loadPerspective === undefined) {
      setPerspective(null);
      return;
    }
    const seq = snapshot.timeline[snapshot.timeline.length - 1]?.seq ?? 0;
    let cancelled = false;
    void loadPerspective(selected, seq).then((value) => {
      if (!cancelled) setPerspective(value);
    });
    return () => {
      cancelled = true;
    };
  }, [loadPerspective, selected, snapshot.timeline]);

  const thoughts = useMemo(
    () =>
      selected === null
        ? snapshot.thoughts
        : snapshot.thoughts.filter((thought) => thought.seat === selected),
    [snapshot.thoughts, selected],
  );

  const current = snapshot.timeline[cursor] ?? snapshot.timeline[snapshot.timeline.length - 1];

  return (
    <div className="replay replay--galgame">
      <header className="replay__top">
        <h1 className="replay__title">复盘</h1>
        <nav className="replay__menu" aria-label="复盘菜单">
          <button type="button" className="button" onClick={() => setPanel('seats')}>
            身份
          </button>
          <button type="button" className="button" onClick={() => setPanel('perspective')}>
            视角
          </button>
          <button type="button" className="button" onClick={() => setPanel('timeline')}>
            时间线
          </button>
          <button type="button" className="button" onClick={() => setPanel('thoughts')}>
            推理
          </button>
          {postmortem === undefined || playerSeat === undefined ? null : (
            <button
              type="button"
              className="button"
              onClick={() => {
                setPostmortemStarted(true);
                setPostmortemVisible(true);
              }}
            >
              赛后拷问
            </button>
          )}
        </nav>
        <div className="replay__summary" role="status">
          <strong>
            {snapshot.result === 'wolf' ? `${ROLE_LABELS.wolf}阵营胜利` : '好人阵营胜利'}
          </strong>
          <span>{snapshot.winCondition}</span>
          <span>
            共 {snapshot.timeline.length} 条记录 · 降级 {snapshot.degraded.length} 次
          </span>
          {snapshot.usage === undefined || snapshot.usage.calls === 0 ? null : (
            <span>
              模型调用 {snapshot.usage.calls} 次，输入 {snapshot.usage.inputTokens} / 输出{' '}
              {snapshot.usage.outputTokens} tokens
            </span>
          )}
          <button
            type="button"
            className="button button--primary"
            onClick={onRestart}
            disabled={restarting}
          >
            {restarting ? '正在开新局…' : '再来一局'}
          </button>
        </div>
      </header>

      <main className="replay__main">
        <section className="feed replay-feed" aria-label="复盘消息记录">
          <h2>消息记录</h2>
          <ol className="feed__list">
            {snapshot.timeline.map((entry, index) => (
              <li
                key={entry.seq}
                className={`feed__line${index === cursor ? ' feed__line--highlight' : ''}`}
              >
                <span className="feed__tag">
                  {entry.day === 0 ? '开局' : dayLabel(entry.day, entry.phase)}
                </span>
                <button type="button" className="replay-entry" onClick={() => setCursor(index)}>
                  {entry.text}
                </button>
              </li>
            ))}
            {postmortemEntries.map((entry, index) => (
              <li key={`pm-${index}`} className="feed__line">
                <span className="feed__tag">赛后拷问</span>
                <span className="feed__seat">
                  {entry.seat} 号问 {entry.target} 号
                </span>
                <span className="feed__text">
                  {entry.question}（答：{entry.answer}）
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section
          className={`voice-stage replay-voice${postmortemStarted ? ' replay-voice--flow' : ''}`}
          aria-label="当前复盘台词"
        >
          {postmortemStarted && postmortem !== undefined && playerSeat !== undefined ? (
            <>
              {postmortemVisible ? (
                <div className="postmortem__actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => setPostmortemVisible(false)}
                  >
                    收起赛后拷问
                  </button>
                </div>
              ) : (
                <div className="replay-voice__ask">
                  <span className="voice-stage__speaker">赛后拷问</span>
                  <p className="voice-stage__text">赛后拷问已开始，历史仍保留在页面上。</p>
                  <div className="postmortem__actions">
                    <button
                      type="button"
                      className="button button--primary"
                      onClick={() => setPostmortemVisible(true)}
                    >
                      继续拷问
                    </button>
                  </div>
                </div>
              )}
              <div hidden={!postmortemVisible}>
                <PostmortemPanel
                  snapshot={snapshot}
                  playerSeat={playerSeat}
                  ask={postmortem}
                  voiceEnabled={voiceEnabled}
                  {...(voicePostmortemAudio === undefined
                    ? {}
                    : { voiceAudio: voicePostmortemAudio })}
                  embedded
                  onEntries={(entries) =>
                    setPostmortemEntries((previous) => [...previous, ...entries])
                  }
                />
              </div>
            </>
          ) : postmortem !== undefined && playerSeat !== undefined ? (
            <div className="replay-voice__ask">
              <span className="voice-stage__speaker">赛后拷问</span>
              <p className="voice-stage__text">身份已经公开。是否开始赛后拷问环节？</p>
              <div className="postmortem__actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => {
                    setPostmortemStarted(true);
                    setPostmortemVisible(true);
                  }}
                >
                  开始拷问
                </button>
              </div>
            </div>
          ) : current === undefined ? null : (
            <>
              <button
                type="button"
                className="button"
                onClick={() => setCursor((v) => Math.max(0, v - 1))}
              >
                上一条
              </button>
              <div className="voice-stage__line">
                <span className="voice-stage__speaker">
                  {current.day === 0 ? '开局' : dayLabel(current.day, current.phase)}
                </span>
                <p className="voice-stage__text">{current.text}</p>
              </div>
              <button
                type="button"
                className="button"
                onClick={() => setCursor((v) => Math.min(snapshot.timeline.length - 1, v + 1))}
              >
                下一条
              </button>
            </>
          )}
        </section>
      </main>

      {panel === null ? null : (
        <div className="replay__drawer-backdrop" onClick={() => setPanel(null)} role="presentation">
          <section
            className="replay__drawer"
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="replay__drawer-head">
              <h2>
                {panel === 'seats'
                  ? '身份'
                  : panel === 'perspective'
                    ? '视角'
                    : panel === 'timeline'
                      ? '时间线'
                      : '推理'}
              </h2>
              <button type="button" className="button" onClick={() => setPanel(null)}>
                关闭
              </button>
            </header>
            <div className="replay__drawer-body">
              {panel === 'seats' ? (
                <ul>
                  {snapshot.seats.map((seat) => (
                    <li key={seat.seat}>
                      {seat.seat} 号：{seat.roleLabel}
                      {seat.personaLabel === null ? '' : `（${seat.personaLabel}）`}
                      {seat.alive ? '' : '（已出局）'}
                    </li>
                  ))}
                </ul>
              ) : null}
              {panel === 'perspective' ? (
                <>
                  <PerspectiveFilter
                    seats={snapshot.seats}
                    selected={selected}
                    onSelect={setSelected}
                  />
                  {perspective === null ? null : (
                    <section aria-label="席位视角">
                      <h3>{perspective.seat} 号当时知道什么</h3>
                      <ul>
                        {perspective.view.publicEvents.map((event) => (
                          <li key={`pub-${event.seq}`}>公开：{eventTypeLabel(event.type)}</li>
                        ))}
                        {perspective.view.privateEvents.map((event) => (
                          <li key={`priv-${event.seq}`}>私有：{eventTypeLabel(event.type)}</li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              ) : null}
              {panel === 'timeline' ? (
                <Timeline
                  entries={snapshot.timeline}
                  degraded={snapshot.degraded}
                  highlightSeq={highlight}
                />
              ) : null}
              {panel === 'thoughts' ? (
                <section aria-label="推理">
                  {thoughts.length === 0 ? <p>这一局没有记录到推理。</p> : null}
                  {thoughts.map((thought) => (
                    <button
                      key={`${thought.seq}-${thought.seat}`}
                      type="button"
                      className="thought__jump"
                      onClick={() => {
                        setHighlight(thought.seq);
                        setPanel(null);
                        setCursor(
                          Math.max(
                            0,
                            snapshot.timeline.findIndex((entry) => entry.seq === thought.seq),
                          ),
                        );
                      }}
                    >
                      <ThoughtCard
                        thought={thought}
                        when={whenLabel(thought.seq, snapshot.timeline)}
                      />
                    </button>
                  ))}
                </section>
              ) : null}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
