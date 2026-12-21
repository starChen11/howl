import { useCallback, useEffect, useRef, useState } from 'react';

import type { PostmortemRequest } from '@shared/postmortem';
import type { ReplaySnapshot } from '@shared/replay';

import { ApiClient, type GameViewResponse } from './api';
import { canSelfExpose } from './app-helpers';
import { initialStreamState, streamReducer, type StreamState } from './use-stream';

/**
 * 对局会话 hook（RFC-032 按 STYLE-6 从 App.tsx 拆出）。
 *
 * 维护稳定的 ApiClient 实例、视图轮询、SSE 流、服务端对齐倒计时、结算慢重试、
 * 复盘拉取以及全部玩家提交动作。
 */
export function useGameSession(gameId: string, client?: ApiClient) {
  const clientRef = useRef<ApiClient | null>(null);
  if (clientRef.current === null) clientRef.current = client ?? new ApiClient();
  const api = clientRef.current;

  const [view, setView] = useState<GameViewResponse | null>(null);
  const [stream, setStream] = useState<StreamState>(initialStreamState);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replay, setReplay] = useState<ReplaySnapshot | null>(null);
  const [restarting, setRestarting] = useState(false);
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
      const timerKey =
        next.timer === null || next.timer === undefined
          ? `${next.view.phase}|none`
          : `${next.view.phase}|${next.timer.phase}|${next.timer.totalSeconds}`;
      const phaseChanged = timerPhase.current !== timerKey;
      timerPhase.current = timerKey;
      if (voiceResetPhase.current !== next.view.phase) {
        voiceResetPhase.current = null;
        setRemaining((current) => {
          if (next.timer === null || next.timer === undefined) return null;
          const server = Math.max(0, next.timer.remainingSeconds);
          return phaseChanged ||
            current === null ||
            server === next.timer.totalSeconds ||
            Math.abs(current - server) > 5
            ? server
            : current;
        });
      }
    } catch (cause) {
      try {
        const snapshot = await api.replay(gameId);
        if (snapshot !== null) {
          setReplay(snapshot);
          return;
        }
      } catch {
        /* 对局与复盘均不可读时走下方错误上报 */
      }
      reportError(cause instanceof Error ? cause.message : '读取对局失败');
    }
  }, [api, gameId, reportError]);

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

  // 快照已接管页面。终局不再轮询局内视图，避免已释放的对局反复读取整份记录。
  const replayReady =
    replay?.gameId === gameId && (view === null || view.view.phase === 'FINISHED');
  useEffect(() => {
    if (replayReady) return;
    void refresh();
    const close = api.openStream(gameId, (message) =>
      setStream((previous) => streamReducer(previous, message, Date.now())),
    );
    const timer = setInterval(() => void refresh(), 150);
    return () => {
      close();
      clearInterval(timer);
    };
  }, [api, gameId, refresh, replayReady]);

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

  const syncDraft = useCallback(
    (text: string) => {
      void api.draft(gameId, text);
    },
    [api, gameId],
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
      if (view === null) return;
      const result = await api.submit(gameId, {
        action: { ...action, ts: Date.now(), seat: view.view.self.seat } as never,
        expectedVersion: view.version,
      });
      if (!result.ok) reportError(result.error.message);
      else setError(null);
      await refresh();
    },
    [api, gameId, refresh, reportError, view],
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

  return {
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
  };
}
