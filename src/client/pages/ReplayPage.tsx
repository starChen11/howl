import { useEffectEvent, useEffect, useMemo, useRef, useState } from 'react';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

import { assignCharacters, characterForSeat } from '../characters/roster';
import { CharacterAvatar } from '../components/CharacterAvatar';
import { CurtainCall } from '../components/CurtainCall';
import type { PostmortemEntry } from '../components/PostmortemPanel';
import type { PostmortemVoiceAudio } from '../components/postmortem-voice';
import { ReplayDrawer, ReplayDrawerContent } from '../components/ReplayDrawer';
import { ReplayInspector } from '../components/ReplayInspector';
import { ReplayPostmortemBar } from '../components/ReplayPostmortemBar';
import { ReplayMoments } from '../components/ReplayMoments';
import { useReplayPostmortem } from '../use-replay-postmortem';
import { useReplayNavigation } from '../use-replay-navigation';
import { Timeline } from '../components/Timeline';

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
  const [panel, setPanel] = useState<Panel>(null);
  const openPanel = (next: NonNullable<Panel>, opener: HTMLButtonElement) => {
    // WebKit 点击或触摸按钮后不一定聚焦。让抽屉记住这次的真实入口。
    opener.focus({ preventScroll: true });
    setPanel(next);
  };
  const nav = useReplayNavigation(snapshot, initialCurtainOpen);
  const { curtainOpen, toggleCurtain } = nav;
  const { current, activeSeq, mobileTab, setMobileTab } = nav;
  const [seedCopied, setSeedCopied] = useState(false);
  const seedTimerRef = useRef<number | null>(null);
  const interrogation = useReplayPostmortem();
  const [postmortemEntries, setPostmortemEntries] = useState<PostmortemEntry[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [perspectiveError, setPerspectiveError] = useState<string | null>(null);
  const [perspective, setPerspective] = useState<{
    seat: number;
    seq: number;
    view: ProjectedContext;
  } | null>(null);

  const characters = useMemo(() => assignCharacters(snapshot.seed), [snapshot.seed]);
  const canLoad = loadPerspective !== undefined;
  const requestView = useEffectEvent(async (seat: number, seq: number) =>
    loadPerspective?.(seat, seq),
  );
  useEffect(() => {
    setPerspective(null);
    setPerspectiveError(null);
    if (selected === null || !canLoad || activeSeq < 1) return;
    let cancelled = false;
    void requestView(selected, activeSeq)
      .then((value) => {
        if (!cancelled && value?.seat === selected && value.seq === activeSeq)
          setPerspective(value);
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          typeof error === 'object' &&
          error &&
          'status' in error &&
          error.status === 410
        )
          setPerspectiveError('该视角已不可用，仍可查看完整复盘。');
      });
    return () => {
      cancelled = true;
    };
  }, [activeSeq, canLoad, selected, snapshot.gameId]);

  useEffect(
    () => () => {
      if (seedTimerRef.current !== null) window.clearTimeout(seedTimerRef.current);
    },
    [],
  );

  const thoughts = useMemo(
    () =>
      selected === null
        ? snapshot.thoughts
        : snapshot.thoughts.filter((thought) => thought.seat === selected),
    [snapshot.thoughts, selected],
  );

  const copySeed = () => {
    const text = String(snapshot.seed);
    if (typeof navigator === 'undefined' || navigator.clipboard?.writeText === undefined) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setSeedCopied(true);
        if (seedTimerRef.current !== null) window.clearTimeout(seedTimerRef.current);
        seedTimerRef.current = window.setTimeout(() => {
          setSeedCopied(false);
          seedTimerRef.current = null;
        }, 1_500);
      })
      .catch(() => undefined);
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
            onClick={toggleCurtain}
          >
            {curtainOpen ? '收起谢幕' : '重看谢幕'}
          </button>
          <button
            type="button"
            className="button"
            onClick={(event) => openPanel('seats', event.currentTarget)}
          >
            身份
          </button>
          <button
            type="button"
            className="button"
            onClick={(event) => openPanel('perspective', event.currentTarget)}
          >
            视角
          </button>
          <button
            type="button"
            className="button"
            onClick={(event) => openPanel('thoughts', event.currentTarget)}
          >
            推理
          </button>
          {postmortem === undefined || playerSeat === undefined ? null : (
            <button
              type="button"
              className="button"
              aria-expanded={interrogation.visible}
              onClick={(event) => interrogation.open(event.currentTarget)}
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
          onEnterReplay={toggleCurtain}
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
                  aria-label={`筛选 ${seat.seat}号 · ${profile.name}（${seat.roleLabel}） · ${seat.alive ? '存活' : '已出局'}`}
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
                      <span className="replay__seat-role">
                        {seat.roleLabel}
                        {seat.personaLabel === null ? '' : `（${seat.personaLabel}）`}
                      </span>
                      <span className="replay__seat-status">{seat.alive ? '存活' : '已出局'}</span>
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
          ref={nav.timelineTab}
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
        <div ref={nav.workspace} className={`replay__workspace replay__workspace--${mobileTab}`}>
          <section className="replay__col replay__col--timeline" aria-label="复盘消息记录">
            <ReplayMoments items={nav.items} activeSeq={activeSeq} select={nav.follow} />
            <Timeline
              entries={snapshot.timeline}
              degraded={snapshot.degraded}
              highlightSeq={nav.selection.initial ? null : activeSeq}
              selectedSeq={activeSeq}
              onSelectEntry={nav.select}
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
              initial={nav.selection.initial}
              onFollow={nav.follow}
              onBack={nav.back}
              backLabel={nav.backLabel}
              perspectiveError={perspectiveError}
              thoughts={thoughts}
              perspective={perspective}
              hidePerspective={panel === 'perspective'}
              hideThoughts={panel === 'thoughts'}
              onSelectSeat={setSelected}
              onJumpSeq={nav.select}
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
          session={interrogation}
          onEntries={(entries) => setPostmortemEntries((previous) => [...previous, ...entries])}
          onPrev={() => nav.step(-1)}
          onNext={() => nav.step(1)}
        />
      </main>

      <ReplayDrawer open={panel !== null} title={drawerTitle} onClose={() => setPanel(null)}>
        <ReplayDrawerContent
          panel={panel}
          snapshot={snapshot}
          characters={characters}
          selected={selected}
          perspective={perspective}
          perspectiveError={perspectiveError}
          thoughts={thoughts}
          onSelectSeat={setSelected}
          onJumpThought={(seq) => {
            nav.select(seq);
            setPanel(null);
          }}
        />
      </ReplayDrawer>
    </div>
  );
}
