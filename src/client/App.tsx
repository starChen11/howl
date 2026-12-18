import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { GameViewResponse } from './api';
import type { ProjectedContext } from '@shared/project';
import { isSpeechEvent } from '@shared/events';
import { ApiClient } from './api';
import {
  boardAnnouncement,
  buildBoard,
  effectiveBadge,
  effectiveSheriffSeat,
  hasCastSheriffVote,
  hasPendingSheriffChoice,
  isSheriffElectionPhase,
  lastWordsViewOf,
  maskDeathsDuringElection,
  ownDayVote,
  ownWithdrawalDecision,
  sheriffElectionOf,
  sheriffOrderOptions,
  shouldHideDeaths,
} from './game-state';
import { IdCard } from './components/IdCard';
import { VoteInput, VoteReceipt } from './components/VoteInput';
import { ShootInput } from './components/ShootInput';
import { SelfExposeButton } from './components/SelfExposeButton';
import { NightAction } from './components/NightAction';
import { EventPanel, buildPanelEntries } from './components/EventPanel';
import { SpectatorBar } from './components/SpectatorBar';
import { Notepad } from './components/Notepad';
import { toggleTruth, initialTruthState } from './state/truth-view';
const ReplayPage = lazy(() =>
  import('./pages/ReplayPage').then((m) => ({ default: m.ReplayPage })),
);
import type { ReplaySnapshot } from '@shared/replay';
import { causeLabel, dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';
import type { PostmortemRequest } from '@shared/postmortem';
import { SeatGrid } from './components/SeatGrid';
import { SpeechFeed, type SpeechLine } from './components/SpeechFeed';
import { SpeechInput } from './components/SpeechInput';
import { StatusBar } from './components/StatusBar';
import { GameMenu } from './components/GameMenu';
import { ResultModal } from './components/ResultModal';
import {
  BadgeTransferPanel,
  SheriffOrderPicker,
  SheriffSignup,
  SheriffVoteInput,
  SheriffWithdraw,
} from './components/SheriffPanel';
import { latestKeyResult } from './key-result';
import { announcementsFrom, type Announcement } from './voice';
import { VoiceStage } from './components/VoiceStage';
import { streamReducer, initialStreamState, type StreamState } from './use-stream';

/**
 * 对局界面（RFC-012）。
 *
 * 数据只有两个来源：`GET /api/games/:id` 的**投影**与 SSE 的增量。
 * 界面不推进状态机（ARCH-9）——所有 action 都 POST 到服务端。
 */
export function App({ gameId, client }: { gameId: string; client?: ApiClient }) {
  // 客户端实例必须**在多次渲染之间保持同一个**：`client` 出现在 effect 的依赖里，
  // 每次渲染新建一个会让 SSE 订阅与轮询在每次渲染时重建——浏览器会对同一个流
  // 反复重连，日志里就是刷屏的 `stream closed prematurely`（真实 bug，e2e 没抓到
  // 是因为测试注入的假 client 恰好是稳定的）。
  const clientRef = useRef<ApiClient | null>(null);
  if (clientRef.current === null) clientRef.current = client ?? new ApiClient();
  const api = clientRef.current;
  const [view, setView] = useState<GameViewResponse | null>(null);
  const [stream, setStream] = useState<StreamState>(initialStreamState);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedResultSeq, setDismissedResultSeq] = useState(0);
  const [wolfTarget, setWolfTarget] = useState<number | null>(null);
  const [truth, setTruth] = useState(initialTruthState);
  const [truthData, setTruthData] = useState<TruthView | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [replay, setReplay] = useState<ReplaySnapshot | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceCurrent, setVoiceCurrent] = useState<Announcement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settlementSlow, setSettlementSlow] = useState(false);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const voiceResetPhase = useRef<string | null>(null);
  const timerPhase = useRef<string | null>(null);

  const errorAt = useRef(0);
  const reportError = useCallback((message: string) => {
    errorAt.current = Date.now();
    setError(message);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.game(gameId);
      setView(next);
      setError((current) =>
        current !== null && Date.now() - errorAt.current > 3_000 ? null : current,
      );
      // 不能只看 view.phase：夜间会从狼聊切到狼票/查验/用药，阶段名仍是 NIGHT。
      // 把 timer 自己的 phase 和总时长也纳入 key，才能在新计时开始时校准。
      const timerKey =
        next.timer === null || next.timer === undefined
          ? `${next.view.phase}|none`
          : `${next.view.phase}|${next.timer.phase}|${next.timer.totalSeconds}`;
      const phaseChanged = timerPhase.current !== timerKey;
      timerPhase.current = timerKey;
      // 语音播完后，玩家计时从完整时长重新显示；刷新不能被服务端的旧剩余秒数覆盖。
      if (voiceResetPhase.current !== next.view.phase) {
        voiceResetPhase.current = null;
        setRemaining((current) => {
          if (next.timer === null || next.timer === undefined) return null;
          const server = Math.max(0, next.timer.remainingSeconds);
          // 同一阶段内以本地每秒递减为准；轮询回来的旧值只差 1 秒时
          // 覆盖会造成 100/99/100/99 式抖动。阶段切换或明显漂移才校准。
          return phaseChanged ||
            current === null ||
            server === next.timer.totalSeconds ||
            Math.abs(current - server) > 5
            ? server
            : current;
        });
      }
    } catch (cause) {
      // 对局已被释放（GET 410）时仍然可以看复盘：这里退到复盘接口。
      // 回落成功不算错误——否则 150ms 轮询会在已释放局反复显示 410。
      try {
        const snapshot = await api.replay(gameId);
        if (snapshot !== null) {
          setReplay(snapshot);
          return;
        }
      } catch {
        // 对局读不到时保留原错误并让下面的加载/错误分支显示出来。
      }
      reportError(cause instanceof Error ? cause.message : '读取对局失败');
    }
  }, [api, gameId]);

  // 首夜竞选期间，投影里即使提前出现了死亡也不能进界面（RFC-022 §13.1）。
  // 这里统一算一份「可展示」的视图，下面所有渲染都读它。
  const safeView = useMemo(
    () => (view === null ? null : maskDeathsDuringElection(view.view)),
    [view],
  );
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

  // 还有待决定（例如出局后的开枪、死亡警长选警徽去向）时不开放真相视图：
  // 否则可以直接按身份挑人。服务端尚未为警长动作产出 `pending` 时，用相位 + 警长字段兜底。
  const deciding =
    view !== null &&
    ((view.view.pending !== null && view.view.pending !== undefined) ||
      hasPendingSheriffChoice(view.view));
  useEffect(() => {
    if (deciding && truth.enabled) setTruth({ enabled: false });
  }, [deciding, truth.enabled]);

  // 真人倒计时不是「视图切到你就开跑」：语音还占着画面，或「天亮了」等结果弹窗
  // 还盖着输入区时不报 ready。blocked 每 5 秒当心跳；15 秒没心跳由服务端自动放行。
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

  // 终局后取复盘（RFC-014）：同一个页面切换，不加路由。
  useEffect(() => {
    if (view?.view.phase !== 'FINISHED') return;
    let cancelled = false;
    void api.replay(gameId).then((snapshot) => {
      if (!cancelled) setReplay(snapshot);
    });
    return () => {
      cancelled = true;
    };
  }, [api, gameId, view?.view.phase]);

  useEffect(() => {
    void refresh();
    const close = api.openStream(gameId, (message) =>
      setStream((previous) => streamReducer(previous, message, Date.now())),
    );
    // 轮询快一点：夜间结算/天亮公告要尽快反映到界面（SSE 只承载发言流）。
    const timer = setInterval(() => void refresh(), 150);
    return () => {
      close();
      clearInterval(timer);
    };
  }, [api, gameId, refresh]);

  useEffect(() => {
    if (deciding && (blockingOpen || voiceActive)) return;
    const timer = setInterval(
      () => setRemaining((value) => (value === null ? null : Math.max(0, value - 1))),
      1_000,
    );
    return () => clearInterval(timer);
  }, [blockingOpen, voiceActive, deciding]);

  // 计时归零后服务端应在短时间内用合法默认动作结算。仍无进展时给出可见状态与重试，
  // 不再把玩家留在「时间到」的死画面里（CR-020 / RUL-22）。
  useEffect(() => {
    if (remaining !== 0 || view === null || view.view.phase === 'FINISHED') {
      setSettlementSlow(false);
      setRetryNote(null);
      return;
    }
    setSettlementSlow(false);
    const timer = setTimeout(() => setSettlementSlow(true), 3_000);
    return () => clearTimeout(timer);
  }, [remaining, view?.version, view?.view.phase]);

  // 草稿同步（RFC-011 AC-6）：超时后服务端用最后一次草稿提交，而不是丢成弃权。
  const syncDraft = useCallback(
    (text: string) => {
      void api.draft(gameId, text);
    },
    [api, gameId],
  );

  const board = useMemo(() => (safeView === null ? null : buildBoard(safeView)), [safeView]);
  const panelEntries = useMemo(
    () => (safeView === null ? [] : buildPanelEntries(safeView)),
    [safeView],
  );

  const postmortem = useCallback(
    (body: PostmortemRequest) => api.postmortem(gameId, body),
    [api, gameId],
  );
  const voicePostmortemAudio = useCallback(
    (seat: number, text: string) => api.voicePostmortemAudio(gameId, seat, text),
    [api, gameId],
  );

  const restart = useCallback(() => {
    // 已释放局的 view 是 null，但快照里仍保有开局时的 aiMode（RFC-014 §2.5）。
    const aiMode = view?.ai?.mode ?? replay?.aiMode;
    if (aiMode === undefined) {
      reportError('缺少本局 AI 模式，无法确认再来一局');
      return;
    }
    setRestarting(true);
    void api.restart(aiMode).then((nextGameId) => {
      if (nextGameId !== null) window.location.search = `?game=${nextGameId}`;
      else {
        setRestarting(false);
        reportError('再来一局失败，请重试');
      }
    });
  }, [api, replay?.aiMode, reportError, view?.ai?.mode]);

  const jumpTo = useCallback((seq: number) => {
    setHighlight(seq);
    // 滚动到对应发言（用 data-seq 精确定位）
    const target = document.querySelector(`[data-seq="${seq}"]`);
    (target as HTMLElement | null)?.scrollIntoView?.({ block: 'center' });
  }, []);

  const onToggleTruth = useCallback(async () => {
    const next = toggleTruth(truth);
    setTruth(next);
    if (!next.enabled) {
      setTruthData(null);
      return;
    }
    // 真相数据只对已出局者开放；服务端活着会回 403（SEC-6）。
    setTruthData(await api.truth(gameId));
  }, [api, gameId, truth]);

  // 语音队列在 VoiceStage 内维护（RFC-025）；这里只负责开关。

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen((value) => !value);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 读屏公告只在「阶段 / 天数 / 轮到谁」变化时更新；跟着倒计时每秒刷会淹掉读屏（C-123）。
  const [announcement, setAnnouncement] = useState('');
  const announcementKey =
    safeView === null ? '' : `${safeView.phase}|${safeView.day}|${board?.speakingSeat ?? 'x'}`;
  useEffect(() => {
    if (safeView === null) return;
    // 播报里不放倒计时：它每秒都变，会把读屏刷屏。
    setAnnouncement(boardAnnouncement(safeView));
  }, [announcementKey]);

  const eventTimes = useMemo(() => {
    if (safeView === null) return new Map<number, string>();
    const times = new Map<number, string>();
    const all = [...safeView.publicEvents, ...safeView.privateEvents].sort((a, b) => a.seq - b.seq);
    let day = 1;
    let night = 1;
    let current = `第 ${night} 夜`;
    for (const event of all) {
      if (event.type === 'GAME_STARTED') {
        day = 1;
        night = 1;
        current = `第 ${night} 夜`;
      } else if (event.type === 'NIGHT_STARTED') {
        night += 1;
        current = `第 ${night} 夜`;
      } else if (event.type === 'DAY_STARTED') {
        day = (event.payload as { day?: number }).day ?? day;
        current = `第 ${day} 天`;
      }
      // 首日警长竞选发生在 DAY_STARTED 之前；它的标签属于「第 1 天」，
      // 不能因为此前还在夜里就写成「第 1 夜 · 竞选发言」。
      if (event.type.startsWith('SHERIFF')) current = `第 ${day} 天`;
      times.set(event.seq, current);
    }
    return times;
  }, [safeView]);

  const lines: SpeechLine[] = useMemo(() => {
    if (safeView === null) return [];
    // DEGRADED 的 fallbackText 指回它替代的那条发言（同席位、同文的最近一条）。
    // 用 committed 事件而不是只用流状态来标：刷新 / 重连之后标注也不会消失（C-269）。
    const degradedSeqs = new Set<number>();
    safeView.publicEvents.forEach((event, index) => {
      if (event.type !== 'DEGRADED') return;
      const payload = event.payload as { seat?: number; fallbackText?: string };
      if (payload.seat === undefined || payload.fallbackText === undefined) return;
      for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
        const candidate = safeView.publicEvents[earlier];
        if (candidate === undefined || !isSpeechEvent(candidate)) continue;
        const speech = candidate.payload as { seat?: number; text?: string };
        if (speech.seat === payload.seat && speech.text === payload.fallbackText) {
          degradedSeqs.add(candidate.seq);
          break;
        }
      }
    });
    const committed = safeView.publicEvents
      .filter(
        (event) =>
          event.type === 'SPEECH' || event.type === 'SHERIFF_SPEECH' || event.type === 'LAST_WORDS',
      )
      .map((event) => {
        const payload = event.payload as { seat: number; text: string };
        const when = eventTimes.get(event.seq);
        return {
          id: event.seq,
          seat: payload.seat,
          text: payload.text,
          ...(when === undefined ? {} : { when }),
          // 竞选发言、遗言与白天发言分开显示，避免把阶段进度误读成正式发言。
          ...(event.type === 'SHERIFF_SPEECH'
            ? { tag: '竞选发言' }
            : event.type === 'LAST_WORDS'
              ? { tag: '遗言' }
              : {}),
          ...(degradedSeqs.has(event.seq) ? { degraded: true } : {}),
        };
      })
      // 同一个人连续两条完全相同的正文只保留一条（引擎正常不会产生；
      // 这里兜住流式/重连造成的重复渲染）。
      .filter((line, index, list) => {
        const previous = list[index - 1];
        return previous === undefined || previous.seat !== line.seat || previous.text !== line.text;
      });
    const liveText =
      stream.phase === 'degraded'
        ? stream.fallbackText
        : stream.phase === 'speaking' || stream.phase === 'done'
          ? stream.text
          : null;
    const live: SpeechLine[] =
      liveText === null
        ? []
        : [
            {
              id: 1_000_000,
              seat: stream.seat ?? 0,
              text: liveText,
              ...(stream.phase === 'degraded' ? { degraded: true } : {}),
            },
          ];
    // 流式发言结束后，引擎的同一条 SPEECH 也会进入 committed；两者文本相同就
    // 不要再显示第二遍（真实模型流式接入后出现的「同一人连发两条」）。
    const liveLine = live[0];
    if (liveLine === undefined) return committed;
    const matchesLive = (line: SpeechLine) =>
      line.seat === liveLine.seat && line.text === liveLine.text;
    if (committed.some(matchesLive)) {
      // 降级消息的短句通常先作为 committed SPEECH 出现；把标注补回那一条，别新增重复行。
      return liveLine.degraded === true
        ? committed.map((line) => (matchesLive(line) ? { ...line, degraded: true } : line))
        : committed;
    }
    return [...committed, ...live];
  }, [eventTimes, safeView, stream]);

  const wolfLines: SpeechLine[] = useMemo(() => {
    if (safeView === null || safeView.self.role !== 'wolf') return [];
    // 狼队讨论是只对狼开放的档案：整局的狼聊都保留，白天也能回看，
    // 不再只截取当前这一夜。
    return safeView.privateEvents
      .filter((event) => event.type === 'WOLF_CHAT_POSTED')
      .map((event) => {
        const payload = event.payload as { seat: number; text: string };
        return {
          id: event.seq,
          seat: payload.seat,
          text: payload.text,
          when: eventTimes.get(event.seq) ?? '',
          tag: '狼队讨论',
        };
      });
  }, [eventTimes, safeView]);

  useEffect(() => {
    if (view === null) return;
    if (voiceActive) {
      voiceResetPhase.current = view.view.phase;
      return;
    }
    if (voiceResetPhase.current !== view.view.phase || view.timer === undefined) return;
    // 只有轮到玩家自己发言/遗言时，语音结束才从头计时。
    // 狼队讨论等 AI 间的对话不应把讨论倒计时重置回满。
    const playerTurn = board !== null && board.speakingSeat === view.view.self.seat;
    if (playerTurn && view.timer !== null) setRemaining(view.timer.totalSeconds);
    voiceResetPhase.current = null;
  }, [voiceActive, view, board]);

  if (view === null || board === null) {
    if (replay !== null) {
      return (
        <Suspense fallback={<p role="status">正在载入…</p>}>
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
      <>
        <p role="status">正在发牌…</p>
        {error === null ? null : (
          <p className="app__error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  if (view.view.phase === 'FINISHED' && replay !== null) {
    return (
      <Suspense fallback={<p role="status">正在载入…</p>}>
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
  const election = sheriffElectionOf(display);
  const sheriffSeat = effectiveSheriffSeat(display);
  const badge = effectiveBadge(display);
  const orderOptions = sheriffOrderOptions(display);
  const selfSeat = ctx.self.seat;
  const electionActive = isSheriffElectionPhase(ctx.phase);
  const badgeTransferMine =
    ctx.phase === 'DAY_BADGE_TRANSFER' && sheriffSeat === selfSeat && !ctx.self.alive;
  const orderMine = ctx.phase === 'DAY_SHERIFF_ORDER' && sheriffSeat === selfSeat && ctx.self.alive;
  const withdrawalDecision = ownWithdrawalDecision(ctx);
  const castSheriffVote = hasCastSheriffVote(ctx);
  const dayVote = ownDayVote(ctx);

  const keyResult = blockingKeyResult;
  const speaking = board.speakingSeat;
  const myTurn = speaking === selfSeat;
  const lastWords = lastWordsViewOf(display);
  const lastWordsMine = lastWords !== null && lastWords.current === selfSeat;
  const speechCopy = speechCopyFor(ctx.phase);

  const expose = async () => {
    try {
      // 玩家可能开着确认条过了几个轮询；提交前取最新版本，避免一次 409 后就静默。
      const latest = await api.game(gameId);
      const result = await api.submit(gameId, {
        action: { type: 'SELF_EXPOSE', ts: Date.now(), seat: latest.view.self.seat },
        expectedVersion: latest.version,
      });
      if (!result.ok) {
        reportError(result.error.message);
        await refresh();
        return;
      }
      setError(null);
      await refresh();
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : '自曝失败，请重试');
    }
  };

  /** 警长类动作共用的提交路径（座位、时间戳、版本号都只有一处）。 */
  const sheriffAction = async (action: Record<string, unknown>) => {
    const result = await api.submit(gameId, {
      action: { ...action, ts: Date.now(), seat: selfSeat } as never,
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  const nightAction = async (action: {
    type: string;
    target?: number;
    text?: string;
    potion?: string;
    confirmed?: boolean;
  }) => {
    const result = await api.submit(gameId, {
      action: { ...action, ts: Date.now(), seat: ctx.self.seat } as never,
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  const shoot = async (target: number | null) => {
    const result = await api.submit(gameId, {
      action: {
        type: 'HUNTER_SHOOT',
        ts: Date.now(),
        seat: ctx.self.seat,
        ...(target === null ? {} : { target: target as never }),
      },
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  const submit = async (text: string) => {
    const result = await api.submit(gameId, {
      action: { type: 'SPEECH', ts: Date.now(), seat: ctx.self.seat, text },
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  const vote = async (target: number) => {
    const result = await api.submit(gameId, {
      action: {
        type: 'VOTE',
        ts: Date.now(),
        seat: ctx.self.seat,
        target: (target < 0 ? 'abstain' : target) as never,
      },
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  const retrySettlement = async () => {
    try {
      const resumed = await api.resume(gameId);
      setRetryNote(
        resumed.started
          ? '已重新启动结算。'
          : '服务端仍在处理上一轮，不会重复开循环；请稍后刷新查看。',
      );
      await refresh();
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : '刷新状态失败');
    }
  };

  const sheriffVote = async (target: number) => {
    await sheriffAction({ type: 'SHERIFF_VOTE', target: target < 0 ? 'abstain' : target });
  };

  const skip = async () => {
    const result = await api.submit(gameId, {
      action: { type: 'SPEECH_SKIP', ts: Date.now(), seat: ctx.self.seat },
      expectedVersion: view.version,
    });
    if (!result.ok) reportError(result.error.message);
    else setError(null);
    await refresh();
  };

  return (
    <div className="app">
      <StatusBar
        day={board.day}
        phase={board.phase}
        aliveCount={board.aliveCount}
        remaining={remaining}
        speakingSeat={board.speakingSeat}
        sheriffSeat={sheriffSeat}
        badge={badge}
        aiMode={view.ai?.mode}
        aiModel={view.ai?.model}
      />
      {remaining === 0 && view.view.phase !== 'FINISHED' ? (
        <p className="settlement" role="status">
          时间到，正在
          {view.view.phase === 'DAY_VOTE' || view.view.phase === 'DAY_VOTE_RUNOFF'
            ? '计票'
            : '结算'}
          …{' '}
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
          <button type="button" className="button" onClick={() => setMenuOpen(true)}>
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
        />
      </main>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <footer className="app__footer">
        {voiceOn && safeView !== null ? (
          <VoiceStage
            gameId={gameId}
            api={api}
            announcements={announcementsFrom(safeView, safeView.self.seat)}
            phaseHint={phaseHintOf(safeView, board)}
            autoAdvance={autoAdvance}
            ttsEnabled={view.voiceTts === true}
            onActiveChange={setVoiceActive}
            onCurrentChange={setVoiceCurrent}
          />
        ) : null}
        {display.self.alive || ctx.pending !== null || badgeTransferMine ? null : (
          <SpectatorBar truthEnabled={truth.enabled} onToggleTruth={() => void onToggleTruth()} />
        )}
        {shouldHideDeaths(ctx) || !truth.enabled || truthData === null ? null : (
          <section className="truth" aria-label="真相视图">
            <h2>真相视图</h2>
            <ul>
              {truthData.seats.map((seat) => (
                <li key={seat.seat}>
                  {seat.seat} 号：{seat.roleLabel}
                  {seat.alive ? '' : '（已出局）'}
                  {seat.actions.length > 0 ? `：${seat.actions.join('；')}` : ''}
                </li>
              ))}
            </ul>
            <h3>狼队票型</h3>
            <ul>
              {truthData.wolfVotes.length === 0 ? <li>还没有狼队投票。</li> : null}
              {truthData.wolfVotes.map((round, index) => (
                <li key={`wolf-${round.day}-${index}`}>
                  第 {round.day} 夜：
                  {round.votes
                    .map(
                      (vote) => `${vote.seat}→${vote.target === 'abstain' ? '弃权' : vote.target}`,
                    )
                    .join('、')}
                  {round.tied === undefined ? '' : `（平票：${round.tied.join('、')}）`}
                </li>
              ))}
            </ul>
            <h3>出局</h3>
            <ul>
              {truthData.deaths.length === 0 ? <li>还没有人出局。</li> : null}
              {truthData.deaths.map((death, index) => (
                <li key={`${death.seat}-${index}`}>
                  {death.seat} 号（
                  {dayLabel(
                    death.day,
                    death.cause === 'wolf' || death.cause === 'poison' ? 'NIGHT' : 'DAY',
                  )}
                  ，{causeLabel(death.cause)}）
                </li>
              ))}
            </ul>
            {(truthData.degraded ?? []).length === 0 ? null : (
              <>
                <h3>系统补位</h3>
                <ul>
                  {(truthData.degraded ?? []).map((entry, index) => (
                    <li key={`${entry.seat}-${entry.day}-${index}`}>
                      {entry.seat} 号（第 {entry.day}{' '}
                      天）：本轮模型未给出可用结果，已用系统默认动作补齐
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        {ctx.phase === 'DAY_SHERIFF_SIGNUP' && display.self.alive ? (
          <SheriffSignup
            election={election}
            selfSeat={selfSeat}
            onSignup={(run) => void sheriffAction({ type: 'SHERIFF_SIGNUP', run })}
          />
        ) : null}
        {ctx.phase === 'DAY_SHERIFF_WITHDRAW' ? (
          <SheriffWithdraw
            candidates={election.candidates}
            withdrawn={election.withdrawn}
            selfSeat={selfSeat}
            decided={withdrawalDecision}
            onWithdraw={(withdraw) => void sheriffAction({ type: 'SHERIFF_WITHDRAW', withdraw })}
          />
        ) : null}
        {(ctx.phase === 'DAY_SHERIFF_VOTE' || ctx.phase === 'DAY_SHERIFF_RUNOFF') &&
        election.isVoter &&
        display.self.alive &&
        !castSheriffVote ? (
          <SheriffVoteInput
            election={election}
            selfSeat={selfSeat}
            onVote={(target) => void sheriffVote(target)}
          />
        ) : null}
        {orderMine ? (
          <SheriffOrderPicker
            options={orderOptions}
            onChoose={(startSeat, direction) =>
              void sheriffAction({ type: 'SHERIFF_ORDER', startSeat, direction })
            }
          />
        ) : null}
        {badgeTransferMine ? (
          <BadgeTransferPanel
            targets={ctx.aliveSeats.filter((seat) => seat !== selfSeat)}
            onTransfer={(target) => void sheriffAction({ type: 'BADGE_TRANSFER', target })}
          />
        ) : null}
        {(display.self.alive && myTurn) || lastWordsMine ? (
          voiceActive ? (
            <p className="input__hint" role="status">
              语音播报结束后自动显示输入区…
            </p>
          ) : (
            <SpeechInput
              remaining={remaining ?? 0}
              onSubmit={submit}
              onSkip={skip}
              onDraft={syncDraft}
              heading={speechCopy.heading}
              hint={speechCopy.hint}
              submitLabel={speechCopy.submitLabel}
              skipLabel={speechCopy.skipLabel}
            />
          )
        ) : null}
        {ctx.pending === 'chat' ||
        ctx.pending === 'kill' ||
        ctx.pending === 'check' ||
        ctx.pending === 'witch' ||
        ctx.wolfVoteOpen === true ? (
          <NightAction
            pending={
              ctx.pending === 'wolf-vote' || ctx.pending === 'wolf-runoff'
                ? ctx.pending
                : ctx.wolfVoteOpen === true
                  ? 'wolf-vote'
                  : (ctx.pending as 'chat' | 'kill' | 'check' | 'witch')
            }
            hasVoted={currentWolfVotes(ctx.privateEvents).some(
              (vote) => vote.seat === ctx.self.seat,
            )}
            chatSeconds={view.timer?.totalSeconds ?? 100}
            currentRemaining={remaining}
            readyAfterSeconds={view.ai?.mode === 'scripted' ? 5 : 30}
            readySeats={currentNightWolfEvents(ctx.privateEvents)
              .filter((event) => event.type === 'WOLF_READY_MARKED')
              .map((event) => (event.payload as { seat: number }).seat)}
            wolfCount={
              ctx.knowledge.teammates.filter((teammate) => ctx.aliveSeats.includes(teammate))
                .length + 1
            }
            selfReady={currentNightWolfEvents(ctx.privateEvents).some(
              (event) =>
                event.type === 'WOLF_READY_MARKED' &&
                (event.payload as { seat: number }).seat === ctx.self.seat,
            )}
            onReady={() => void nightAction({ type: 'WOLF_READY' })}
            waiting={
              ctx.wolfVoteOpen === true &&
              ctx.pending !== 'wolf-vote' &&
              ctx.pending !== 'wolf-runoff'
            }
            targets={
              ctx.wolfCandidates ??
              ctx.legalTargets
                .filter(
                  (target) =>
                    typeof target === 'number' &&
                    target !== ctx.self.seat &&
                    // 刀人不能指向队友（旧 WOLF_KILL 路径仍保留这一过滤）
                    !(ctx.pending === 'kill' && ctx.knowledge.teammates.includes(target)),
                )
                .map((target) => Number(target))
            }
            wolfVotes={currentWolfVotes(ctx.privateEvents)}
            selfSeat={ctx.self.seat}
            localTarget={wolfTarget}
            selfConfirmed={currentWolfVotes(ctx.privateEvents).some(
              (vote) => vote.seat === ctx.self.seat && vote.confirmed,
            )}
            onConfirmVote={() => {
              // 原子确认：直接带目标提交一条 confirmed 的票，避免「选择还没落库、
              // 确认按钮已可点」的竞态。
              const target =
                wolfTarget ??
                currentWolfVotes(ctx.privateEvents).find((vote) => vote.seat === ctx.self.seat)
                  ?.target;
              if (typeof target !== 'number') return;
              setWolfTarget(null);
              void nightAction({ type: 'WOLF_VOTE', target, confirmed: true });
            }}
            potions={ctx.knowledge.potions}
            killTarget={ctx.knowledge.knownKillTarget}
            onChat={(text) => void nightAction({ type: 'WOLF_CHAT', text })}
            onTarget={(target) =>
              void nightAction(
                ctx.wolfVoteOpen === true
                  ? (setWolfTarget(target), { type: 'WOLF_VOTE', target, confirmed: false })
                  : {
                      type: ctx.pending === 'kill' ? 'WOLF_KILL' : 'SEER_CHECK',
                      target,
                    },
              )
            }
            onWitch={(choice) => {
              if (choice === 'none') {
                void nightAction({ type: 'WITCH_ACT', potion: 'none' });
                return;
              }
              const [potion, raw] = choice.split(':');
              void nightAction({
                type: 'WITCH_ACT',
                potion: potion as 'heal' | 'poison',
                target: Number(raw),
              });
            }}
          />
        ) : null}
        {ctx.pending === 'shoot' ? (
          <ShootInput
            targets={ctx.legalTargets
              .filter((target) => typeof target === 'number' && target !== ctx.self.seat)
              .map((target) => Number(target))}
            onShoot={(target) => void shoot(target)}
          />
        ) : null}
        {display.self.alive && (ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF') ? (
          dayVote === undefined ? (
            <VoteInput
              targets={ctx.legalTargets
                .filter(
                  (target) =>
                    typeof target === 'number' &&
                    target !== ctx.self.seat &&
                    // 第二道防线：即使服务端清单晚了一拍，客户端也不显示已知出局的人。
                    ctx.aliveSeats.includes(target),
                )
                .map((target) => Number(target))}
              allowAbstain={ctx.phase === 'DAY_VOTE'}
              onVote={vote}
            />
          ) : (
            <VoteReceipt target={dayVote.target} />
          )
        ) : null}
        {display.self.alive && ctx.self.role === 'wolf' && canSelfExpose(ctx.phase) ? (
          <SelfExposeButton onExpose={() => void expose()} />
        ) : null}
      </footer>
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
      {keyResult !== null && keyResult.seq > dismissedResultSeq ? (
        <ResultModal result={keyResult} onClose={() => setDismissedResultSeq(keyResult.seq)} />
      ) : null}
    </div>
  );
}

interface SpeechCopy {
  heading: string;
  hint: string;
  submitLabel: string;
  skipLabel: string;
}

/** 竞选 / PK / 归票复用同一个输入框，只换文案（RFC-022 §7）。 */
function speechCopyFor(phase: string): SpeechCopy {
  switch (phase) {
    case 'DAY_SHERIFF_SPEECH':
      return {
        heading: '竞选发言',
        hint: '你是警上候选人：说说你为什么适合当警长，以及你打算怎么带队。',
        submitLabel: '发言',
        skipLabel: '跳过',
      };
    case 'DAY_SHERIFF_PK':
      return {
        heading: 'PK 发言',
        hint: '平票了：再说一轮，争取警下的票。',
        submitLabel: '发言',
        skipLabel: '跳过',
      };
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return {
        heading: '警长归票发言',
        hint: '所有人都说完了。这是你额外的一次归票发言，说完就进入投票。',
        submitLabel: '归票发言',
        skipLabel: '跳过',
      };
    case 'DAY_LAST_WORDS':
      return {
        heading: '遗言',
        hint: '你已经出局。这是你最后一段公开发言：可以留下判断、提醒或怀疑对象。',
        submitLabel: '发表遗言',
        skipLabel: '跳过',
      };
    default:
      return {
        heading: '你的发言',
        hint: '可以说说：你怀疑谁、为什么；你相信谁、为什么。',
        submitLabel: '发言',
        skipLabel: '过',
      };
  }
}

/** 自曝在竞选期间也能提交（RFC-022 §2.2）；归票阶段引擎只收发言。 */
function canSelfExpose(phase: string): boolean {
  return (
    phase === 'DAY_SPEECH' ||
    phase === 'DAY_PK_SPEECH' ||
    phase === 'DAY_VOTE' ||
    isSheriffElectionPhase(phase)
  );
}

/**
 * 当前这一轮狼队票型（RUL-13）。
 *
 * 不能把整局的 `WOLF_VOTE_CAST` 都算进去：唱票（`WOLF_VOTE_REVEALED`）会开新一轮，
 * 跨夜与跨轮都要重置，否则界面会显示上一轮甚至上一夜的票。
 */
export function currentNightWolfEvents<T extends { type: string; payload: unknown }>(
  events: T[],
): T[] {
  // 新一夜从「上一次唱票/刀口」之后开始：聊天、准备、票型都只取这一段。
  let start = 0;
  events.forEach((event, index) => {
    if (event.type === 'WOLF_VOTE_REVEALED' || event.type === 'WOLF_KILL_CHOSEN') {
      start = index + 1;
    }
  });
  return events.slice(start);
}

function currentWolfVotes(
  events: { type: string; payload: unknown }[],
): { seat: number; target: number | 'abstain'; confirmed: boolean }[] {
  const votes = new Map<number, { seat: number; target: number | 'abstain'; confirmed: boolean }>();
  for (const event of currentNightWolfEvents(events)) {
    if (event.type === 'WOLF_VOTE_CAST') {
      const payload = event.payload as {
        seat: number;
        target: number | 'abstain';
        confirmed: boolean;
      };
      votes.set(payload.seat, payload);
    }
    if (event.type === 'WOLF_VOTE_CONFIRMED') {
      const payload = event.payload as { seat: number };
      const existing = votes.get(payload.seat);
      if (existing !== undefined) votes.set(payload.seat, { ...existing, confirmed: true });
    }
  }
  return [...votes.values()];
}

/** 没有台词时也告诉玩家“现在是哪一段、谁在行动”。 */
function phaseHintOf(ctx: ProjectedContext, board: ReturnType<typeof buildBoard>): string {
  const day = `第 ${ctx.day} 天`;
  const night = `第 ${ctx.day} 夜`;
  if (ctx.phase === 'NIGHT') {
    switch (ctx.pending) {
      case 'chat':
        return `${night} · 狼队正在讨论今晚刀谁。`;
      case 'kill':
      case 'wolf-vote':
      case 'wolf-runoff':
        return `${night} · 狼队正在选择袭击目标。`;
      case 'check':
        return `${night} · ${ROLE_LABELS.seer}正在查验一名玩家的身份。`;
      case 'witch':
        return `${night} · ${ROLE_LABELS.witch}正在决定是否用药。`;
      case 'shoot':
        return `${night} · ${ROLE_LABELS.hunter}正在决定是否开枪。`;
      default:
        return `${night} · 夜间行动正在结算。`;
    }
  }
  switch (ctx.phase) {
    case 'NIGHT_WOLF_CHAT':
      return `${night} · 狼队正在讨论今晚刀谁。`;
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF':
      return `${night} · 狼队正在投票选择袭击目标。`;
    case 'NIGHT_SEER':
      return `${night} · ${ROLE_LABELS.seer}正在查验一名玩家的身份。`;
    case 'NIGHT_WITCH':
      return `${night} · ${ROLE_LABELS.witch}正在决定是否用药。`;
    case 'NIGHT_HUNTER_SHOOT':
      return `${night} · ${ROLE_LABELS.hunter}正在决定是否开枪。`;
    case 'NIGHT_RESOLVE':
      return `${night} · 夜间行动正在结算。`;
    case 'DAY_ANNOUNCE':
      return `${day} · 正在公布昨夜死讯。`;
    case 'DAY_SHERIFF_SIGNUP':
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_WITHDRAW':
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF':
      return `${day} · 警长竞选正在进行。`;
    case 'DAY_SPEECH':
    case 'DAY_PK_SPEECH':
      return board.speakingSeat === null
        ? `${day} · 正在轮流发言。`
        : `${day} · ${board.speakingSeat} 号正在发言。`;
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
      return `${day} · 正在投票决定放逐谁。`;
    case 'DAY_LAST_WORDS':
      return `${day} · 出局玩家正在发表遗言。`;
    case 'FINISHED':
      return '本局已经结束。';
    default:
      return `${day} · 等待下一步行动。`;
  }
}
