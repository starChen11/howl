import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';

import { dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';

import type { ApiClient } from './api';
import {
  buildEventTimes,
  buildSpeechLines,
  buildWolfLines,
  currentNightWolfEvents,
} from './app-helpers';
import { EventPanel, buildPanelEntries } from './components/EventPanel';
import { GameFooter } from './components/GameFooter';
import { GameMenu } from './components/GameMenu';
import { IdCard } from './components/IdCard';
import { Notepad } from './components/Notepad';
import { ResultModal } from './components/ResultModal';
import { SeatGrid } from './components/SeatGrid';
import { SpeechFeed } from './components/SpeechFeed';
import { StatusBar } from './components/StatusBar';
import {
  boardAnnouncement,
  buildBoard,
  effectiveBadge,
  effectiveSheriffSeat,
  hasPendingSheriffChoice,
  isSheriffElectionPhase,
  maskDeathsDuringElection,
} from './game-state';
import { latestKeyResult } from './key-result';
import { initialTruthState, toggleTruth } from './state/truth-view';
import { useGameSession } from './use-game-session';
import type { Announcement } from './voice';

const ReplayPage = lazy(() =>
  import('./pages/ReplayPage').then((m) => ({ default: m.ReplayPage })),
);

export { currentNightWolfEvents };

/**
 * 对局界面（RFC-012 / RFC-032）。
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
  const [voiceOn, setVoiceOn] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceCurrent, setVoiceCurrent] = useState<Announcement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const safeView = useMemo(
    () => (view === null ? null : maskDeathsDuringElection(view.view)),
    [view],
  );
  const theme = safeView !== null && safeView.phase.startsWith('NIGHT') ? 'night' : 'day';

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

  const deciding =
    view !== null &&
    ((view.view.pending !== null && view.view.pending !== undefined) ||
      hasPendingSheriffChoice(view.view));
  useEffect(() => {
    if (deciding && truth.enabled) setTruth({ enabled: false });
  }, [deciding, truth.enabled]);

  useEffect(() => {
    if (!deciding) return;
    const status = blockingOpen || voiceActive ? 'blocked' : 'ready';
    const report = (): void => {
      if (typeof api.turnStatus === 'function') void api.turnStatus(gameId, status);
    };
    report();
    if (status === 'ready') return;
    const timer = setInterval(report, 5_000);
    return () => clearInterval(timer);
  }, [api, gameId, deciding, blockingOpen, voiceActive, view?.version]);

  useEffect(() => {
    if (deciding && (blockingOpen || voiceActive)) return;
    const timer = setInterval(
      () => setRemaining((value) => (value === null ? null : Math.max(0, value - 1))),
      1_000,
    );
    return () => clearInterval(timer);
  }, [blockingOpen, voiceActive, deciding, setRemaining]);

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

  const onToggleTruth = useCallback(async () => {
    const next = toggleTruth(truth);
    setTruth(next);
    if (!next.enabled) {
      setTruthData(null);
      return;
    }
    setTruthData(await api.truth(gameId));
  }, [api, gameId, truth]);

  // Escape 分层优先级：ResultModal > GameMenu > VoiceStage > 打开菜单。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (blockingOpen || menuOpen) return;
      setMenuOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blockingOpen, menuOpen]);

  const [announcement, setAnnouncement] = useState('');
  const announcementKey =
    safeView === null ? '' : `${safeView.phase}|${safeView.day}|${board?.speakingSeat ?? 'x'}`;
  useEffect(() => {
    if (safeView === null) return;
    setAnnouncement(boardAnnouncement(safeView));
  }, [announcementKey]);

  const eventTimes = useMemo(() => buildEventTimes(safeView), [safeView]);
  const lines = useMemo(
    () => buildSpeechLines(safeView, eventTimes, stream),
    [eventTimes, safeView, stream],
  );
  const wolfLines = useMemo(() => buildWolfLines(safeView, eventTimes), [eventTimes, safeView]);

  useEffect(() => {
    if (view === null) return;
    if (voiceActive) {
      voiceResetPhase.current = view.view.phase;
      return;
    }
    if (voiceResetPhase.current !== view.view.phase || view.timer === undefined) return;
    const playerTurn = board !== null && board.speakingSeat === view.view.self.seat;
    if (playerTurn && view.timer !== null) setRemaining(view.timer.totalSeconds);
    voiceResetPhase.current = null;
  }, [voiceActive, view, board, setRemaining, voiceResetPhase]);

  if (view === null || board === null) {
    if (replay !== null) {
      return (
        <Suspense
          fallback={
            <p className="loading-card" role="status">
              正在载入…
            </p>
          }
        >
          <ReplayPage
            snapshot={replay}
            onRestart={restart}
            restarting={restarting}
            voiceEnabled={voiceOn}
            voicePostmortemAudio={voicePostmortemAudio}
            postmortem={postmortem}
            loadPerspective={(seat, seq) => api.replayPerspective(gameId, seat, seq)}
            {...(replay.playerSeat === undefined ? {} : { playerSeat: replay.playerSeat })}
          />
          {error === null ? null : (
            <p className="app__error" role="alert">
              {error}
            </p>
          )}
        </Suspense>
      );
    }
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

  if (view.view.phase === 'FINISHED' && replay !== null) {
    return (
      <Suspense
        fallback={
          <p className="loading-card" role="status">
            正在载入…
          </p>
        }
      >
        <ReplayPage
          snapshot={replay}
          playerSeat={view.view.self.seat}
          voiceEnabled={voiceOn}
          voicePostmortemAudio={voicePostmortemAudio}
          postmortem={postmortem}
          loadPerspective={(seat, seq) => api.replayPerspective(gameId, seat, seq)}
          restarting={restarting}
          onRestart={restart}
        />
        {error === null ? null : (
          <p className="app__error" role="alert">
            {error}
          </p>
        )}
      </Suspense>
    );
  }

  const ctx = view.view;
  const display = safeView ?? maskDeathsDuringElection(ctx);
  const sheriffSeat = effectiveSheriffSeat(display);
  const badge = effectiveBadge(display);
  const electionActive = isSheriffElectionPhase(ctx.phase);

  return (
    <div className="app" data-theme={theme}>
      <StatusBar
        day={board.day}
        phase={board.phase}
        aliveCount={board.aliveCount}
        remaining={remaining}
        speakingSeat={board.speakingSeat}
        sheriffSeat={sheriffSeat ?? null}
        badge={badge}
        aiMode={view.ai?.mode}
        aiModel={view.ai?.model}
      />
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
      <main className={`app__main${voiceActive ? ' app__main--voice' : ''}`}>
        <div className="app__side">
          <IdCard ctx={display} />
          <button type="button" className="button app__menu-btn" onClick={() => setMenuOpen(true)}>
            菜单（ESC）
          </button>
        </div>
        <SpeechFeed
          lines={
            voiceCurrent === null ? lines : lines.filter((line) => line.id <= voiceCurrent.seq)
          }
          wolfLines={
            voiceCurrent === null
              ? wolfLines
              : wolfLines.filter((line) => line.id <= voiceCurrent.seq)
          }
          wolfActive={ctx.phase === 'NIGHT' && ctx.pending === 'chat'}
          highlightSeq={highlight}
          thinkingSeat={stream.phase === 'thinking' ? stream.seat : null}
          streamError={stream.phase === 'error'}
        />
      </main>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <GameFooter
        gameId={gameId}
        api={api}
        view={view}
        display={display}
        board={board}
        sheriffSeat={sheriffSeat ?? null}
        remaining={remaining}
        voiceOn={voiceOn}
        autoAdvance={autoAdvance}
        voiceActive={voiceActive}
        onVoiceActiveChange={setVoiceActive}
        onVoiceCurrentChange={setVoiceCurrent}
        truthEnabled={truth.enabled}
        truthData={truthData}
        onToggleTruth={() => void onToggleTruth()}
        wolfTarget={wolfTarget}
        onWolfTargetChange={setWolfTarget}
        onDraft={syncDraft}
        onSubmitAction={submitAction}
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
        onVoiceChange={setVoiceOn}
        autoAdvance={autoAdvance}
        onAutoAdvanceChange={setAutoAdvance}
        seatsPanel={<SeatGrid seats={board.seats} />}
        eventsPanel={<EventPanel entries={panelEntries} onJump={jumpTo} />}
        notesPanel={<Notepad gameId={gameId} />}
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
