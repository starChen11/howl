import { useCallback, useEffect, useMemo, useState } from 'react';

import { dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';

import type { ApiClient } from './api';
import { presentTurn } from './board-presentation';
import {
  buildEventTimes,
  buildSpeechLines,
  buildWolfLines,
  currentNightWolfEvents,
} from './app-helpers';
import { assignCharacters, characterForSeat, resolveCharacterSeed } from './characters/roster';
import { EventPanel, buildPanelEntries } from './components/EventPanel';
import { GameFooter } from './components/GameFooter';
import { GameMenu } from './components/GameMenu';
import { GameStageColumn } from './components/GameStageColumn';
import { IdCard } from './components/IdCard';
import { Notepad } from './components/Notepad';
import { ReplayShell } from './components/ReplayShell';
import { ResultModal } from './components/ResultModal';
import { SeatGrid } from './components/SeatGrid';
import { SeatRoster } from './components/SeatRoster';
import { StatusBar } from './components/StatusBar';
import { TruthModal } from './components/TruthModal';
import {
  boardAnnouncement,
  buildBoard,
  effectiveBadge,
  effectiveSheriffSeat,
  hasPendingSheriffChoice,
  isSheriffElectionPhase,
  maskDeathsDuringElection,
  shouldHideDeaths,
} from './game-state';
import { latestKeyResult } from './key-result';
import { initialTruthState, toggleTruth } from './state/truth-view';
import { useGameSession } from './use-game-session';
import { shouldPlayActionTap, useGameSfx } from './use-game-sfx';
import { useVoiceHandoff } from './use-voice-handoff';

export { currentNightWolfEvents };

/**
 * 对局界面（RFC-012 / RFC-032 / RFC-033）。
 *
 * 数据只来自 `GET /api/games/:id` 投影与 SSE 增量；不推进引擎状态（ARCH-9）。
 */
export function App({ gameId, client }: { gameId: string; client?: ApiClient }) {
  const {
    api,
    view,
    stream,
    remaining,
    setRemaining,
    error,
    replay,
    restarting,
    settlementSlow,
    retryNote,
    voiceResetPhase,
    syncDraft,
    postmortem,
    voicePostmortemAudio,
    restart,
    submitAction,
    expose,
    retrySettlement,
  } = useGameSession(gameId, client);

  const [dismissedResultSeq, setDismissedResultSeq] = useState(0);
  const [wolfTarget, setWolfTarget] = useState<number | null>(null);
  const [truth, setTruth] = useState(initialTruthState);
  const [truthData, setTruthData] = useState<TruthView | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileIdCardOpen, setMobileIdCardOpen] = useState(false);

  const characters = useMemo(
    () => assignCharacters(resolveCharacterSeed(view?.seed, gameId)),
    [view?.seed, gameId],
  );

  const safeView = useMemo(
    () => (view === null ? null : maskDeathsDuringElection(view.view)),
    [view],
  );
  const voice = useVoiceHandoff(safeView);
  const { active: voiceActive, enabled: voiceOn, blocksTurn: voiceBlocking } = voice;
  const theme = safeView !== null && safeView.phase.startsWith('NIGHT') ? 'night' : 'day';
  const { sfxOn, setSfxOn, triggerSfx } = useGameSfx({ gameId, theme, display: safeView, voiceOn });
  const submitWithSfx = useCallback(
    async (action: Record<string, unknown>) => {
      if (shouldPlayActionTap(action)) triggerSfx('voteTap');
      await submitAction(action);
    },
    [submitAction, triggerSfx],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => {
      document.documentElement.dataset.theme = 'day';
    };
  }, [theme]);

  const blockingKeyResult =
    safeView === null
      ? null
      : (latestKeyResult(safeView.publicEvents, safeView.day) ??
        ((safeView.phase === 'NIGHT' || safeView.phase === 'NIGHT_WOLF_CHAT') && safeView.day === 1
          ? {
              seq: 1,
              title: dayLabel(safeView.day, safeView.phase),
              body: `天黑请闭眼，${ROLE_LABELS.wolf}开始行动。`,
              tone: 'info' as const,
            }
          : null));
  const blockingOpen = blockingKeyResult !== null && blockingKeyResult.seq > dismissedResultSeq;
  const turnBlocked = blockingOpen || voiceBlocking;

  const deciding =
    view !== null &&
    ((view.view.pending !== null && view.view.pending !== undefined) ||
      hasPendingSheriffChoice(view.view));
  useEffect(() => {
    if (deciding && truth.enabled) {
      setTruth({ enabled: false });
      setTruthData(null);
    }
  }, [deciding, truth.enabled]);

  useEffect(() => {
    if (!deciding) return;
    const status = turnBlocked ? 'blocked' : 'ready';
    const report = (): void => {
      if (typeof api.turnStatus === 'function') void api.turnStatus(gameId, status);
    };
    report();
    if (status === 'ready') return;
    const timer = setInterval(report, 5_000);
    return () => clearInterval(timer);
  }, [api, gameId, deciding, turnBlocked, view?.version]);

  useEffect(() => {
    if (deciding && turnBlocked) return;
    const timer = setInterval(
      () => setRemaining((value) => (value === null ? null : Math.max(0, value - 1))),
      1_000,
    );
    return () => clearInterval(timer);
  }, [turnBlocked, deciding, setRemaining]);

  const board = useMemo(() => (safeView === null ? null : buildBoard(safeView)), [safeView]);
  const panelEntries = useMemo(
    () => (safeView === null ? [] : buildPanelEntries(safeView)),
    [safeView],
  );

  const jumpTo = useCallback((seq: number) => {
    setMenuOpen(false);
    setHighlight(seq);
    const target = document.querySelector(`[data-seq="${seq}"]`);
    (target as HTMLElement | null)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, []);

  const closeTruth = useCallback(() => {
    setTruth({ enabled: false });
    setTruthData(null);
  }, []);

  const onToggleTruth = useCallback(async () => {
    const next = toggleTruth(truth);
    setTruth(next);
    if (!next.enabled) {
      setTruthData(null);
      return;
    }
    setTruthData(await api.truth(gameId));
  }, [api, gameId, truth]);

  const truthModalOpen =
    view !== null && !shouldHideDeaths(view.view) && truth.enabled && truthData !== null;

  // Escape 分层优先级：ResultModal > TruthModal > GameMenu > GalgameStage > 打开菜单。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (blockingOpen || truthModalOpen || menuOpen) return;
      setMenuOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blockingOpen, truthModalOpen, menuOpen]);

  const stage = board && safeView ? presentTurn(board, safeView, voice) : null;
  const notice = safeView && !blockingOpen ? boardAnnouncement(safeView, stage?.notice) : '';
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => setAnnouncement(notice), [notice]);

  const eventTimes = useMemo(() => buildEventTimes(safeView), [safeView]);
  const lines = useMemo(
    () => buildSpeechLines(safeView, eventTimes, stream),
    [eventTimes, safeView, stream],
  );
  const wolfLines = useMemo(() => buildWolfLines(safeView, eventTimes), [eventTimes, safeView]);

  useEffect(() => {
    if (view === null) return;
    if (voiceBlocking) {
      voiceResetPhase.current = view.view.phase;
      return;
    }
    if (voiceResetPhase.current !== view.view.phase || view.timer === undefined) return;
    const playerTurn = board !== null && board.speakingSeat === view.view.self.seat;
    if (playerTurn && view.timer !== null) setRemaining(view.timer.totalSeconds);
    voiceResetPhase.current = null;
  }, [voiceBlocking, view, board, setRemaining, voiceResetPhase]);

  if (replay !== null && (view === null || board === null || view.view.phase === 'FINISHED')) {
    const resolvedPlayerSeat = view?.view.self.seat ?? replay.playerSeat;
    return (
      <ReplayShell
        snapshot={replay}
        onRestart={restart}
        restarting={restarting}
        voiceEnabled={voiceOn}
        voicePostmortemAudio={voicePostmortemAudio}
        postmortem={postmortem}
        loadPerspective={(seat, seq) => api.replayPerspective(gameId, seat, seq)}
        error={error}
        {...(resolvedPlayerSeat === undefined ? {} : { playerSeat: resolvedPlayerSeat })}
      />
    );
  }

  if (view === null || board === null || stage === null) {
    return (
      <main className="loading-card">
        <p role="status">正在发牌…</p>
        {error === null ? null : (
          <p className="app__error" role="alert">
            {error}
          </p>
        )}
      </main>
    );
  }

  const ctx = view.view;
  const display = safeView ?? maskDeathsDuringElection(ctx);
  const sheriffSeat = effectiveSheriffSeat(display);
  const badge = effectiveBadge(display);
  const electionActive = isSheriffElectionPhase(ctx.phase);
  const selfCharacter = characterForSeat(characters, display.self.seat);
  const thinkingSeat = stream.phase === 'thinking' ? stream.seat : null;
  const liveStream =
    stream.phase === 'speaking' && stream.seat !== null && stream.text.length > 0
      ? { seat: stream.seat, text: stream.text }
      : null;

  return (
    <div className="app" data-theme={theme} inert={blockingOpen}>
      <div className="app__top">
        <StatusBar
          day={board.day}
          phase={board.phase}
          aliveCount={board.aliveCount}
          remaining={remaining}
          speakingSeat={board.speakingSeat}
          playback={stage.caption}
          sheriffSeat={sheriffSeat}
          electionFailed={display.publicEvents.some((e) => e.type === 'SHERIFF_ELECTION_FAILED')}
          badge={badge}
          aiMode={view.ai?.mode}
          aiModel={view.ai?.model}
          roleLabel={ROLE_LABELS[display.self.role] ?? display.self.role}
          idCardOpen={mobileIdCardOpen}
          onToggleIdCard={() => setMobileIdCardOpen((open) => !open)}
        />
        <SeatRoster seats={stage.seats} characters={characters} thinkingSeat={thinkingSeat} />
        {remaining === 0 && ctx.phase !== 'FINISHED' ? (
          <p className="settlement" role="status">
            时间到，正在
            {ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF' ? '计票' : '结算'}…{' '}
            {settlementSlow ? (
              <button type="button" className="button" onClick={() => void retrySettlement()}>
                刷新状态
              </button>
            ) : null}
            {retryNote === null ? null : <span role="status">{retryNote}</span>}
          </p>
        ) : null}
        {stream.warned ? (
          <p className="settlement" role="status">
            模型已连续 3 次未给出可用结果，系统用短句补位；对局会继续。
          </p>
        ) : null}
      </div>
      <main className={`app__main${voiceActive ? ' app__main--voice' : ''}`}>
        <div className="app__side">
          <IdCard
            ctx={display}
            character={selfCharacter}
            mobileOpen={mobileIdCardOpen}
            onCloseMobile={() => setMobileIdCardOpen(false)}
          />
          <button
            type="button"
            className="button app__menu-btn"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              setMenuOpen(true);
            }}
          >
            菜单（ESC）
          </button>
        </div>
        <GameStageColumn
          gameId={gameId}
          api={api}
          view={view}
          display={display}
          board={board}
          characters={characters}
          lines={lines}
          wolfLines={wolfLines}
          wolfActive={ctx.phase === 'NIGHT' && ctx.pending === 'chat'}
          highlightSeq={highlight}
          thinkingSeat={thinkingSeat}
          liveStream={liveStream}
          streamError={stream.phase === 'error'}
          voice={voice}
          autoAdvance={autoAdvance}
          onAutoAdvanceChange={setAutoAdvance}
        />
      </main>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <GameFooter
        view={view}
        display={display}
        board={board}
        characters={characters}
        sheriffSeat={sheriffSeat ?? null}
        remaining={remaining}
        voiceActive={voiceActive}
        turnBlocked={turnBlocked}
        truthEnabled={truth.enabled}
        onToggleTruth={() => void onToggleTruth()}
        wolfTarget={wolfTarget}
        onWolfTargetChange={setWolfTarget}
        onDraft={syncDraft}
        onSubmitAction={submitWithSfx}
        onExpose={expose}
      />
      <GameMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        role={ctx.self.role}
        phaseHint={
          electionActive
            ? '竞选阶段：上警的人发言，警下的人投票选出警长。'
            : '轮到你时可以说说你的怀疑；不认识的词可以在帮助里查。'
        }
        voiceOn={voiceOn}
        onVoiceChange={voice.setEnabled}
        autoAdvance={autoAdvance}
        onAutoAdvanceChange={setAutoAdvance}
        sfxOn={sfxOn}
        onSfxChange={setSfxOn}
        seatsPanel={<SeatGrid seats={stage.seats} characters={characters} />}
        eventsPanel={<EventPanel entries={panelEntries} onJump={jumpTo} />}
        notesPanel={<Notepad gameId={gameId} />}
      />
      <TruthModal
        open={truthModalOpen}
        truthData={truthData}
        characters={characters}
        onClose={closeTruth}
      />
      {error === null ? null : (
        <p className="app__error" role="alert">
          {error}
        </p>
      )}
      {blockingKeyResult !== null && blockingOpen ? (
        <ResultModal
          result={blockingKeyResult}
          onClose={() => setDismissedResultSeq(blockingKeyResult.seq)}
        />
      ) : null}
    </div>
  );
}
