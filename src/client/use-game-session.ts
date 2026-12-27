import { useCallback, useEffect, useRef, useState } from 'react';

import type { PostmortemRequest } from '@shared/postmortem';
import type { ReplaySnapshot } from '@shared/replay';

import { ApiClient, type GameViewResponse } from './api';
import { TableReads, type Ballot } from './ballot';
import { isSeat } from './ballot-receipt';
import { canSelfExpose } from './app-helpers';
import { NOOP_STREAM_HOOKS, useStreamSession, type StreamHooks } from './stream-recovery';
import { canAcceptStreamMessage } from './voice-source';
import { WolfTurns, type WolfTurn } from './wolf-turn';

type SessionError = { message: string; at: number; checking: string | undefined };

/** 对局会话 hook（RFC-032 按 STYLE-6 从 App.tsx 拆出）：轮询、SSE、倒计时与玩家提交。 */
export function useGameSession(gameId: string, client?: ApiClient) {
  const clientRef = useRef<ApiClient | null>(null);
  if (clientRef.current === null) clientRef.current = client ?? new ApiClient();
  const api = clientRef.current;

  const [reads] = useState(() => new TableReads(gameId));
  const [ballot, setBallot] = useState<Ballot | null>(null);
  const [wolves] = useState(() => new WolfTurns());
  const [wolfTurn, setWolfTurn] = useState<WolfTurn | null>(null);
  const [released, setReleased] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [view, setView] = useState<GameViewResponse | null>(null);
  const viewRef = useRef<GameViewResponse | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<SessionError | null>(null);
  const [replay, setReplay] = useState<ReplaySnapshot | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [settlementSlow, setSettlementSlow] = useState(false);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const streamHooksRef = useRef<StreamHooks>(NOOP_STREAM_HOOKS);
  const timerPhase = useRef<string | null>(null);
  const reportError = useCallback((message: string, checking?: string) => {
    setError({ message, at: Date.now(), checking });
  }, []);
  const finished = useRef<string | null>(null);
  const readingReplay = useRef<string | null>(null);

  // 先核实局号再接管。保留实际终局投影的模式和座号，错过终局时撤下已过期的牌桌。
  const loadReplay = useCallback(async () => {
    if (finished.current === gameId || readingReplay.current === gameId) return true;
    readingReplay.current = gameId;
    try {
      const snapshot = await api.replay(gameId);
      if (snapshot?.gameId !== gameId) return false;
      finished.current = gameId;
      setView((previous) => (previous?.view.phase === 'FINISHED' ? previous : null));
      setRemaining(null);
      setError(null);
      setReplay(snapshot);
      return true;
    } catch {
      return false;
    } finally {
      if (readingReplay.current === gameId) readingReplay.current = null;
    }
  }, [api, gameId]);

  const release = useCallback(() => {
    reads.released = true;
    streamHooksRef.current.closeStream();
    setReleased(true);
    viewRef.current = null;
    setView(null);
    setBallot(null);
    setRemaining(null);
    reportError('本局已结束，正在读取复盘。');
  }, [reads, reportError]);

  const refreshVersion = useCallback(async (): Promise<number | null> => {
    if (!mounted.current || finished.current === gameId || readingReplay.current === gameId)
      return null;
    if (reads.released) {
      await loadReplay();
      return null;
    }
    const id = reads.begin();
    try {
      const next = await api.game(gameId);
      if (!mounted.current || finished.current === gameId) return null;
      if (!reads.receive(id, next)) {
        return !reads.released && reads.stale(id)
          ? streamHooksRef.current.latestVersion(gameId)
          : null;
      }
      viewRef.current = next;
      setView(next);
      streamHooksRef.current.observeVersion(next.version);
      setBallot(reads.ballot);
      const wolf = wolves.receive(next);
      setWolfTurn(wolf);
      const now = Date.now();
      setError((current) => (current && now - current.at > 3_000 ? null : current));
      const { timer } = next;
      const timerKey = [
        next.view.day,
        next.view.phase,
        wolf?.key,
        timer?.phase,
        timer?.totalSeconds,
        timer?.startedAt,
      ].join('|');
      const phaseChanged = timerPhase.current !== timerKey;
      timerPhase.current = timerKey;
      setRemaining((current) => {
        if (wolf?.expired) return 0;
        if (!timer) return null;
        const server = Math.max(0, timer.remainingSeconds);
        // 同一时限内可提前结束，不能因重复轮询延长或撤回结算。
        if (phaseChanged || current === null || server === 0) return server;
        return Math.min(current, server);
      });
      if (next.view.phase === 'FINISHED' && !(await loadReplay())) reportError('读取复盘失败');
      return next.version;
    } catch (cause) {
      if (!mounted.current || reads.stale(id) || finished.current === gameId) return null;
      // 旧版客户端只给出完整的 410 文案。其他读取错误不能推断牌桌已释放。
      const gone =
        cause instanceof Error &&
        ('status' in cause
          ? cause.status === 410
          : cause.message === '410' || cause.message === '读取对局失败：410');
      if (gone) {
        release();
        if (!(await loadReplay())) reportError('本局已结束，读取复盘失败，请重新核对。');
      } else if (reads.ballot?.stage === 'checking' || reads.ballot?.stage === 'sending') {
        reportError('尚未核实是否收票，请稍后重新核对。', reads.ballot.key);
      } else if (wolves.turn?.stage === 'checking' || wolves.turn?.stage === 'sending') {
        reportError('尚未核实狼队进度，请重新核对。', wolves.turn.key);
      } else reportError(cause instanceof Error ? cause.message : '读取对局失败');
      return null;
    }
  }, [api, gameId, loadReplay, reads, release, reportError, wolves]);

  const refresh = useCallback(async () => void (await refreshVersion()), [refreshVersion]);

  // 快照已接管页面。终局不再轮询局内视图，避免已释放的对局反复读取整份记录。
  const replayReady =
    replay?.gameId === gameId && (view === null || view.view.phase === 'FINISHED');
  const streamSession = useStreamSession({
    api,
    gameId,
    replayReady,
    loadSnapshot: refreshVersion,
    acceptMessage: (message) => canAcceptStreamMessage(message, viewRef.current?.view ?? null),
  });
  streamHooksRef.current = streamSession;
  const { stream } = streamSession;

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

  const syncDraft = useCallback((text: string) => void api.draft(gameId, text), [api, gameId]);

  const postmortem = useCallback(
    (body: PostmortemRequest) => api.postmortem(gameId, body),
    [api, gameId],
  );

  const voicePostmortemAudio = useCallback(
    (seat: number, text: string) => api.voicePostmortemAudio(gameId, seat, text),
    [api, gameId],
  );

  const restart = useCallback(() => {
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

  const submitAction = useCallback(
    async (action: Record<string, unknown>) => {
      if (view === null || reads.released) return;
      const { type, target } = action;
      if (type === 'VOTE' || type === 'SHERIFF_VOTE') {
        if (target !== 'abstain' && !isSeat(target)) return;
        const sent = reads.send(type, target, view);
        if (!sent) {
          if (reads.ballot?.stage === 'ready')
            reportError('牌局已更新，这一票没有送出。请核对当前进度。');
          return;
        }
        setError((current) => (current?.checking ? null : current));
        setBallot(reads.ballot);
        const result = await api
          .submit(gameId, {
            action: { type, target, ts: Date.now(), seat: view.view.self.seat },
            expectedVersion: view.version,
          })
          .catch(() => ({
            ok: false as const,
            uncertain: true,
            error: { message: '连接中断，尚未确认投票结果。' },
          }));
        if (!mounted.current) return;
        if (reads.finish(sent, result)) {
          setBallot(reads.ballot);
          if (!result.ok && 'released' in result && result.released) release();
          else if (!result.ok)
            reportError(result.error.message, result.uncertain ? sent.key : undefined);
          else setError(null);
        }
        await refresh();
        return;
      }
      if (type === 'WOLF_VOTE' || type === 'WOLF_READY' || type === 'WOLF_CHAT') {
        if (remaining === 0) return;
        const sent = wolves.send(action, wolfTurn);
        if (!sent) return;
        setWolfTurn(wolves.turn);
        const result = await api
          .submit(gameId, {
            action: { ...action, ts: Date.now(), seat: view.view.self.seat } as never,
            expectedVersion: sent.version,
          })
          .catch(() => ({
            ok: false as const,
            error: { message: '连接中断，请核对狼队最新进度。' },
          }));
        if (!mounted.current || reads.released) return;
        if (wolves.finish(sent)) {
          // 狼票写入和规则拒绝都会产生事件。旧客户端只返回 ok 时也不能用写前的版本确认。
          const version = result.ok
            ? type === 'WOLF_VOTE'
              ? sent.version + 1
              : undefined
            : 'version' in result.error
              ? result.error.version
              : undefined;
          reads.afterWrite('version' in result ? result.version : version);
          setWolfTurn(wolves.turn);
          if (!result.ok) reportError(result.error.message);
          else setError(null);
        }
        await refresh();
        return;
      }
      const result = await api.submit(gameId, {
        action: { ...action, ts: Date.now(), seat: view.view.self.seat } as never,
        expectedVersion: view.version,
      });
      if (!result.ok) reportError(result.error.message);
      else setError(null);
      await refresh();
    },
    [api, gameId, reads, refresh, release, reportError, view, wolves, wolfTurn, remaining],
  );

  const expose = useCallback(async () => {
    try {
      const latest = await api.game(gameId);
      const { self, phase } = latest.view;
      if (!self.alive || self.role !== 'wolf' || !canSelfExpose(phase)) {
        reportError(!self.alive ? '你已出局，无法自曝。' : '当前阶段已无法自曝，牌局已更新。');
        await refresh();
        return;
      }
      const result = await api.submit(gameId, {
        action: { type: 'SELF_EXPOSE', ts: Date.now(), seat: self.seat },
        expectedVersion: latest.version,
      });
      if (!result.ok) {
        reportError(result.error.message);
        await refresh();
        return;
      }
      setError(null);
      await refresh();
    } catch {
      reportError('未能确认自曝结果，请查看最新牌局。');
      await refresh();
    }
  }, [api, gameId, refresh, reportError]);

  const retrySettlement = useCallback(async () => {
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
  }, [api, gameId, refresh, reportError]);

  function errorMessage() {
    // 只有“尚未确认”随本轮票据变化。明确的拒绝、冲突等错误仍按原时长显示。
    if (!error?.checking) return error?.message ?? null;
    if (wolfTurn?.key === error.checking) return wolfTurn.stage === 'ready' ? null : error.message;
    if (
      ballot?.key !== error.checking ||
      ballot.stage === 'received' ||
      ballot.stage === 'inactive'
    )
      return null;
    if (ballot.stage === 'ready')
      return remaining === 0 ? null : '本轮未收到你的票，请重新选择并确认。';
    return error.message;
  }

  return {
    api,
    ballot,
    wolfTurn,
    released,
    refresh,
    view,
    stream,
    remaining,
    setRemaining,
    error: errorMessage(),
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
  };
}

/** 播报和结果都结束后才能上报可操作。狼队并行操作只等结果层。 */
export function useTurnStatus({
  api,
  gameId,
  deciding,
  turnBlocked,
  version,
  wolfRound,
  setRemaining,
}: {
  api: ApiClient;
  gameId: string;
  deciding: boolean;
  turnBlocked: boolean;
  version: number | undefined;
  wolfRound: string | undefined;
  setRemaining: React.Dispatch<React.SetStateAction<number | null>>;
}) {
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
  }, [api, gameId, deciding, turnBlocked, version]);

  useEffect(() => {
    if (deciding && turnBlocked) return;
    const timer = setInterval(
      () => setRemaining((value) => (value === null ? null : Math.max(0, value - 1))),
      1_000,
    );
    return () => clearInterval(timer);
  }, [turnBlocked, deciding, wolfRound, setRemaining]);
}
