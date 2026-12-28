import { useEffect, useState } from 'react';
import { HEARTBEAT_MS } from '@shared/presence';
import type { ApiClient } from './api';

export function EndedMatch() {
  return (
    <main className="loading-card">
      <p>本局已终止，未计胜负。</p>
      <a className="button" href="/">
        返回首页
      </a>
    </main>
  );
}

export function usePresence(api: ApiClient, gameId: string, replayReady: boolean) {
  const [abandoned, setAbandoned] = useState(false);
  useEffect(() => {
    if (replayReady || abandoned || typeof api.presence !== 'function') return;
    let alive = true;
    const beat = () => {
      void api
        .presence(gameId, 'heartbeat')
        .then((status) => {
          if (alive && status === 'abandoned') setAbandoned(true);
        })
        .catch(() => {});
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    window.addEventListener('online', beat);
    window.addEventListener('pageshow', beat);
    document.addEventListener('visibilitychange', beat);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('online', beat);
      window.removeEventListener('pageshow', beat);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [api, gameId, replayReady, abandoned]);

  const exit = () => {
    if (!window.confirm('退出后将停止本局并释放 AI 会话，无法继续。确认退出本局？')) return;
    void api
      .presence(gameId, 'exit')
      .then(() => window.location.replace('/'))
      .catch(() => window.alert('退出未确认，请检查连接后重试。'));
  };

  return { abandoned, exit };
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
