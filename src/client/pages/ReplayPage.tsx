import { useEffect, useMemo, useState } from 'react';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

import { assignCharacters, characterForSeat } from '../characters/roster';
import { CharacterAvatar } from '../components/CharacterAvatar';
import { CurtainCall } from '../components/CurtainCall';
import { PerspectiveFilter } from '../components/PerspectiveFilter';
import type { PostmortemEntry } from '../components/PostmortemPanel';
import type { PostmortemVoiceAudio } from '../components/postmortem-voice';
import { ReplayDrawer } from '../components/ReplayDrawer';
import { ReplayInspector } from '../components/ReplayInspector';
import { ReplayPostmortemBar } from '../components/ReplayPostmortemBar';
import { ThoughtCard } from '../components/ThoughtCard';
import { Timeline } from '../components/Timeline';
import { formatPerspectiveEvent, whenLabel } from '../replay-helpers';

type Panel = 'seats' | 'perspective' | 'thoughts' | null;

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
  /** 是否默认展开终局 9 人翻牌谢幕（默认 true）。 */
  initialCurtainOpen?: boolean;
}

/**
 * 复盘主视图（RFC-014 AC-19 演进 / RFC-034 §2.1 & §2.2）：
 *
 * - 进入终局先展示 9 人翻牌谢幕板（`CurtainCall`），点击「进入完整复盘」收起并随时可重看；
 * - 首屏直接呈现全员身份条 + 左栏聚合时间线（含票型条与高光标签，严格守住 AC-10 不变锁）
 *   + 右栏「嘴上发言 vs 内心 OS（仅取 reason，AI-5）」双气泡对照与节点视角；
 * - 底部保持全页唯一 `PostmortemPanel` 实例与 `RFC-031` 云端克隆声线链；
 * - 附加复盘抽屉使用无障碍 `ReplayDrawer`（`Escape` + Tab 焦点陷阱 + 归还焦点）。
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
  initialCurtainOpen = true,
}: ReplayPageProps) {
  const [curtainOpen, setCurtainOpen] = useState(initialCurtainOpen);
  const [panel, setPanel] = useState<Panel>(null);
  const [mobileTab, setMobileTab] = useState<'timeline' | 'compare'>('timeline');
  const [seedCopied, setSeedCopied] = useState(false);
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

  const characters = useMemo(() => assignCharacters(snapshot.seed), [snapshot.seed]);
  const current = snapshot.timeline[cursor] ?? snapshot.timeline[snapshot.timeline.length - 1];
  const activeSeq = current?.seq ?? snapshot.timeline[snapshot.timeline.length - 1]?.seq ?? 0;

  useEffect(() => {
    if (selected === null || loadPerspective === undefined) {
      setPerspective(null);
      return;
    }
    let cancelled = false;
    void loadPerspective(selected, activeSeq).then((value) => {
      if (!cancelled) setPerspective(value);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSeq, loadPerspective, selected]);

  const thoughts = useMemo(
    () =>
      selected === null
        ? snapshot.thoughts
        : snapshot.thoughts.filter((thought) => thought.seat === selected),
    [snapshot.thoughts, selected],
  );

  const selectBySeq = (seq: number) => {
    setHighlight(seq);
    const index = snapshot.timeline.findIndex((entry) => entry.seq === seq);
    if (index >= 0) setCursor(index);
  };

  const copySeed = () => {
    const text = String(snapshot.seed);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setSeedCopied(true);
    window.setTimeout(() => setSeedCopied(false), 1_500);
  };

  const drawerTitle = panel === 'seats' ? '身份' : panel === 'perspective' ? '视角' : '推理';

  return (
    <div className="replay replay--galgame">
      <header className="replay__top">
        <h1 className="replay__title">复盘</h1>
        <nav className="replay__menu" aria-label="复盘菜单">
          <button
            type="button"
            className={`button${curtainOpen ? ' button--selected' : ''}`}
            onClick={() => setCurtainOpen((open) => !open)}
          >
            {curtainOpen ? '收起谢幕' : '重看谢幕'}
          </button>
          <button type="button" className="button" onClick={() => setPanel('seats')}>
            身份
          </button>
          <button type="button" className="button" onClick={() => setPanel('perspective')}>
            视角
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
          <button type="button" className="button replay__seed-btn" onClick={copySeed}>
            {seedCopied ? '已复制种子' : `种子 ${snapshot.seed}`}
          </button>
          <span>
            共 {snapshot.timeline.length} 条记录 · 降级 {snapshot.degraded.length} 次
          </span>
          {snapshot.usage === undefined || snapshot.usage.calls === 0 ? null : (
            <span>
              模型调用 {snapshot.usage.calls} 次，输入 {snapshot.usage.inputTokens} / 输出{' '}
              {snapshot.usage.outputTokens} tokens
            </span>
          )}
          {curtainOpen ? null : (
            <button
              type="button"
              className="button button--primary"
              onClick={onRestart}
              disabled={restarting}
            >
              {restarting ? '正在开新局…' : '再来一局'}
            </button>
          )}
        </div>
      </header>

      {curtainOpen ? (
        <CurtainCall
          snapshot={snapshot}
          characters={characters}
          restarting={restarting}
          onEnterReplay={() => setCurtainOpen(false)}
          onRestart={onRestart}
        />
      ) : null}

      <section className="replay__roster" aria-label="全员身份总览">
        <ul className="replay__roster-list">
          {snapshot.seats.map((seat) => {
            const profile = characterForSeat(characters, seat.seat);
            const active = selected === seat.seat;
            return (
              <li key={seat.seat} className="replay__roster-item" data-char={profile.id}>
                <button
                  type="button"
                  className={`replay__seat-chip${active ? ' replay__seat-chip--active' : ''}${
                    seat.alive ? '' : ' replay__seat-chip--dead'
                  }`}
                  aria-pressed={active}
                  aria-label={`筛选 ${seat.seat}号 · ${profile.name}（${seat.roleLabel}）`}
                  onClick={() => setSelected(active ? null : seat.seat)}
                >
                  <CharacterAvatar
                    seat={seat.seat}
                    character={profile}
                    size="xs"
                    dead={!seat.alive}
                  />
                  <span className="replay__seat-chip-text">
                    <strong>
                      {seat.seat}号 · {profile.name}
                    </strong>
                    <span className="replay__seat-chip-sub">
                      {seat.roleLabel}
                      {seat.personaLabel === null ? '' : `（${seat.personaLabel}）`} ·{' '}
                      {seat.alive ? '存活' : '已出局'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="replay__mobile-tabs" role="tablist" aria-label="复盘栏目切换">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'timeline'}
          className={`button${mobileTab === 'timeline' ? ' button--selected' : ''}`}
          onClick={() => setMobileTab('timeline')}
        >
          时间线与票型
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'compare'}
          className={`button${mobileTab === 'compare' ? ' button--selected' : ''}`}
          onClick={() => setMobileTab('compare')}
        >
          发言与内心 OS
        </button>
      </div>

      <main className="replay__main">
        <div className={`replay__workspace replay__workspace--${mobileTab}`}>
          <section className="replay__col replay__col--timeline" aria-label="复盘消息记录">
            <Timeline
              entries={snapshot.timeline}
              degraded={snapshot.degraded}
              highlightSeq={highlight}
              selectedSeq={activeSeq}
              onSelectEntry={selectBySeq}
              characters={characters}
              snapshot={snapshot}
            />
            {postmortemEntries.length === 0 ? null : (
              <div className="replay__pm-log">
                <h3>赛后拷问记录</h3>
                <ol className="feed__list">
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
              </div>
            )}
          </section>

          <div className="replay__col replay__col--compare">
            <ReplayInspector
              snapshot={snapshot}
              characters={characters}
              selectedSeat={selected}
              selectedEntry={current}
              activeSeq={activeSeq}
              thoughts={thoughts}
              perspective={perspective}
              hidePerspective={panel === 'perspective'}
              hideThoughts={panel === 'thoughts'}
              onSelectSeat={setSelected}
              onJumpSeq={(seq) => {
                selectBySeq(seq);
                setMobileTab('timeline');
              }}
            />
          </div>
        </div>

        <ReplayPostmortemBar
          snapshot={snapshot}
          current={current}
          {...(postmortem === undefined ? {} : { postmortem })}
          {...(playerSeat === undefined ? {} : { playerSeat })}
          voiceEnabled={voiceEnabled}
          {...(voicePostmortemAudio === undefined ? {} : { voicePostmortemAudio })}
          postmortemStarted={postmortemStarted}
          postmortemVisible={postmortemVisible}
          onStartPostmortem={() => {
            setPostmortemStarted(true);
            setPostmortemVisible(true);
          }}
          onTogglePostmortem={setPostmortemVisible}
          onEntries={(entries) => setPostmortemEntries((previous) => [...previous, ...entries])}
          onPrev={() => setCursor((value) => Math.max(0, value - 1))}
          onNext={() => setCursor((value) => Math.min(snapshot.timeline.length - 1, value + 1))}
        />
      </main>

      <ReplayDrawer open={panel !== null} title={drawerTitle} onClose={() => setPanel(null)}>
        {panel === 'seats' ? (
          <ul className="replay__drawer-seats">
            {snapshot.seats.map((seat) => {
              const profile = characterForSeat(characters, seat.seat);
              return (
                <li key={seat.seat} className="replay__drawer-seat-row">
                  <CharacterAvatar
                    seat={seat.seat}
                    character={profile}
                    size="xs"
                    dead={!seat.alive}
                  />
                  <span>
                    {seat.seat} 号：{seat.roleLabel}
                    {seat.personaLabel === null ? '' : `（${seat.personaLabel}）`}
                    {seat.alive ? '' : '（已出局）'}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {panel === 'perspective' ? (
          <>
            <PerspectiveFilter
              seats={snapshot.seats}
              selected={selected}
              characters={characters}
              onSelect={setSelected}
            />
            {perspective === null ? null : (
              <section aria-label="抽屉席位视角">
                <h3>
                  {perspective.seat} 号在节点 #{perspective.seq} 当时知道什么
                </h3>
                <ul>
                  {perspective.view.publicEvents.map((event) => (
                    <li key={`pub-${event.seq}`}>公开：{formatPerspectiveEvent(event)}</li>
                  ))}
                  {perspective.view.privateEvents.map((event) => (
                    <li key={`priv-${event.seq}`}>私有：{formatPerspectiveEvent(event)}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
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
                  selectBySeq(thought.seq);
                  setPanel(null);
                }}
              >
                <ThoughtCard thought={thought} when={whenLabel(thought.seq, snapshot.timeline)} />
              </button>
            ))}
          </section>
        ) : null}
      </ReplayDrawer>
    </div>
  );
}
