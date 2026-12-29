import { useCallback, useEffect, useMemo, useState } from 'react';

import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';

import { MusicProvider, useMusicPlayback } from './audio/MusicControl';
import type { ApiClient } from './api';
import { presentTurn, turnCaption } from './board-presentation';
import {
  buildEventTimes,
  buildSpeechLines,
  buildWolfLines,
  currentNightWolfEvents,
  LIVE_STREAM_LINE_ID,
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
import { useDialogInput } from './use-dialog-input';
import { useMobileIdentity } from './use-mobile-identity';
import { useKeyResult } from './use-key-result';
import { initialTruthState, toggleTruth } from './state/truth-view';
import { useGameSession } from './use-game-session';
import { EndedMatch, useTurnStatus } from './use-presence';
import { shouldPlayActionTap, useGameSfx } from './use-game-sfx';
import { useVoiceHandoff } from './use-voice-handoff';

export { currentNightWolfEvents };

/** 数据只来自对局投影与 SSE，界面不推进引擎状态。 */
interface GameProps {
  gameId: string;
  client?: ApiClient;
}
export function App(props: GameProps) {
  return (
    <MusicProvider key={props.gameId}>
      <GameTable {...props} />
    </MusicProvider>
  );
}

function GameTable({ gameId, client }: GameProps) {
  const {
    api,
    ballot,
    wolfTurn,
    released,
    abandoned,
    exit,
    refresh,
    view,
    stream,
    remaining,
    setRemaining,
    error,
    replay,
    restarting,
    settlementSlow,
    retryNote,
    syncDraft,
    postmortem,
    voicePostmortemAudio,
    restart,
    submitAction,
    expose,
    retrySettlement,
  } = useGameSession(gameId, client);

  const [truth, setTruth] = useState(initialTruthState);
  const [truthData, setTruthData] = useState<TruthView | null>(null);
  const [jump, setJump] = useState<{ seq: number } | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const { open: mobileIdCardOpen, toggle, close, hide, panel } = useMobileIdentity();
  const characters = useMemo(
    () => assignCharacters(resolveCharacterSeed(view?.seed, gameId)),
    [view?.seed, gameId],
  );
  const safeView = useMemo(
    () => (view === null ? null : maskDeathsDuringElection(view.view)),
    [view],
  );
  const voice = useVoiceHandoff(view?.view ?? null);
  const { active: voiceActive, enabled: voiceOn, blocksTurn: voiceBlocking } = voice;
  const theme = safeView !== null && safeView.phase.startsWith('NIGHT') ? 'night' : 'day';
  const cue = replay || safeView?.phase === 'FINISHED' ? 'review' : safeView && theme;
  useMusicPlayback(cue, voiceOn && !abandoned);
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

  useDialogInput();
  const { result: blockingKeyResult, dismiss } = useKeyResult(gameId, safeView);
  const blockingOpen = blockingKeyResult !== null;
  const turnBlocked = blockingOpen || voiceBlocking;
  const deciding = ballot
    ? ballot.stage === 'ready' && remaining !== 0
    : view !== null &&
      ((view.view.pending !== null && view.view.pending !== undefined) ||
        hasPendingSheriffChoice(view.view));
  useEffect(() => {
    if (deciding && truth.enabled) {
      setTruth({ enabled: false });
      setTruthData(null);
    }
  }, [deciding, truth.enabled]);

  useTurnStatus({
    api,
    gameId,
    deciding,
    turnBlocked,
    version: view?.version,
    wolfRound: wolfTurn?.key,
    setRemaining,
  });

  const board = useMemo(() => (safeView === null ? null : buildBoard(safeView)), [safeView]);
  const panelEntries = useMemo(
    () => (safeView === null ? [] : buildPanelEntries(safeView)),
    [safeView],
  );

  const jumpTo = useCallback(
    (seq: number) => {
      setMenuOpen(false);
      hide();
      setJump({ seq });
    },
    [hide],
  );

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

  // Escape 分层优先级：ResultModal > TruthModal > GameMenu > GalgameStage > 展开的身份卡 > 打开菜单。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (blockingOpen || truthModalOpen || menuOpen || event.repeat) return;
      if (mobileIdCardOpen) close();
      else setMenuOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blockingOpen, truthModalOpen, menuOpen, mobileIdCardOpen, close]);
  const progress = { ballot, deciding, blockingOpen, remaining };
  const stage = board && safeView ? presentTurn(board, safeView, voice, progress) : null;
  const notice = safeView && !blockingOpen ? boardAnnouncement(safeView, stage?.notice) : '';
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => setAnnouncement(notice), [notice]);
  const eventTimes = useMemo(() => buildEventTimes(safeView), [safeView]);
  const lines = useMemo(
    () => buildSpeechLines(safeView, eventTimes, stream),
    [eventTimes, safeView, stream],
  );
  const wolfLines = useMemo(() => buildWolfLines(safeView, eventTimes), [eventTimes, safeView]);

  if (abandoned) return <EndedMatch />;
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
        {released ? (
          <button className="button" type="button" onClick={() => void refresh()}>
            重新核对
          </button>
        ) : (
          <p role="status">正在发牌…</p>
        )}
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
    stream.phase === 'speaking' &&
    stream.seat !== null &&
    stream.text.trim() &&
    lines.some((line) => line.id === LIVE_STREAM_LINE_ID)
      ? { seat: stream.seat, text: stream.text }
      : null;

  return (
    <div className="app observatory" data-theme={theme} inert={blockingOpen}>
      <div className="app__top">
        <StatusBar
          day={board.day}
          phase={board.phase}
          aliveCount={board.aliveCount}
          remaining={remaining}
          speakingSeat={board.speakingSeat}
          playback={turnCaption(stage.caption, wolfTurn, remaining)}
          sheriffSeat={sheriffSeat}
          electionFailed={display.publicEvents.some((e) => e.type === 'SHERIFF_ELECTION_FAILED')}
          badge={badge}
          warned={stream.warned}
          aiMode={view.ai?.mode}
          aiModel={view.ai?.model}
          roleLabel={ROLE_LABELS[display.self.role] ?? display.self.role}
          hasChecks={display.self.role === 'seer' && display.knowledge.checks.length > 0}
          selfSeat={display.self.seat}
          skill={
            display.self.role === 'witch'
              ? `解药 ${Number(display.knowledge.potions.heal === 'available')} · 毒药 ${Number(display.knowledge.potions.poison === 'available')}`
              : display.self.role === 'hunter'
                ? display.knowledge.canShoot
                  ? '可开枪'
                  : '暂不可开枪'
                : undefined
          }
          onExit={exit}
          onMenu={() => setMenuOpen(true)}
          idCardOpen={mobileIdCardOpen}
          onToggleIdCard={toggle}
        />
        <SeatRoster
          publicEvents={display.publicEvents}
          seats={stage.seats}
          characters={characters}
          thinkingSeat={thinkingSeat}
        />
      </div>
      <main
        className={`app__main${voiceActive ? ' app__main--voice' : ''}${mobileIdCardOpen ? ' app__main--identity' : ''}`}
      >
        <div className="app__side">
          <IdCard
            ctx={display}
            character={selfCharacter}
            mobileOpen={mobileIdCardOpen}
            panelRef={panel}
            onCloseMobile={close}
          />
        </div>
        <GameStageColumn
          identityOpen={mobileIdCardOpen}
          panelEntries={panelEntries}
          gameId={gameId}
          api={api}
          view={view}
          display={display}
          board={board}
          characters={characters}
          lines={lines}
          wolfLines={wolfLines}
          wolfActive={ctx.phase === 'NIGHT' && ctx.pending === 'chat'}
          jump={jump}
          onJump={jumpTo}
          onReadHistory={hide}
          thinkingSeat={thinkingSeat}
          liveStream={liveStream}
          streamError={stream.phase === 'error'}
          voice={voice}
          autoAdvance={autoAdvance}
          onAutoAdvanceChange={setAutoAdvance}
        >
          <GameFooter
            ballot={ballot}
            onRecheck={refresh}
            settlement={
              remaining === 0 && ctx.phase !== 'FINISHED'
                ? { slow: settlementSlow, note: retryNote, retry: retrySettlement }
                : null
            }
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
            wolfTurn={wolfTurn}
            onDraft={syncDraft}
            onSubmitAction={submitWithSfx}
            onExpose={expose}
          />
        </GameStageColumn>
      </main>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <GameMenu
        open={menuOpen}
        onExit={exit}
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
        eventsPanel={
          <EventPanel stageSeq={voice.historyBefore} entries={panelEntries} onJump={jumpTo} />
        }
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
      {blockingKeyResult !== null ? (
        <ResultModal result={blockingKeyResult} onClose={dismiss} />
      ) : null}
    </div>
  );
}
