import { useCallback, useEffect, useRef, useState } from 'react';

import { SNAPSHOT_REQUIRED, type StreamMessage } from '@shared/stream';

import type { ApiClient, OpenStreamOptions } from './api';
import {
  initialStreamState,
  markStreamSynced,
  markUnstable,
  reconcileStreamWithVersion,
  streamReducer,
  type StreamState,
} from './use-stream';

/**
 * 流式订阅断线与超窗恢复控制器（RFC-010 §2.2）。
 *
 * - 收到 `SNAPSHOT_REQUIRED` 后立即关闭失效的 `EventSource`，阻断浏览器带着旧
 *   `Last-Event-ID` 陷入无限重连循环；
 * - 通过 `loadSnapshot` 拉取权威投影业务版本，并与流序号（`resumeAfter` / 已见最大 `id`）
 *   取高值交接，从可信位置重新建立订阅；
 * - 连续超窗恢复受 `MAX_RECOVERY_ATTEMPTS` 上限约束（仅收到有效业务帧才清零，
 *   防止 HTTP 200 立即返回超窗帧导致无限循环）；
 * - `close()` 递增代际号并清理定时器与连接，保证关闭或换局后的晚到异步回调零副作用。
 */

export const MAX_RECOVERY_ATTEMPTS = 3;

export interface StreamRecoveryOptions {
  gameId: string;
  openStream: (
    gameId: string,
    onMessage: (message: StreamMessage) => void,
    options?: OpenStreamOptions,
  ) => () => void;
  /** 拉取并应用权威快照，返回最新业务版本；已关闭、释放、过期或失败时返回 null。 */
  loadSnapshot: () => Promise<number | null>;
  onMessage: (message: StreamMessage) => void;
  onSynced?: (cursor: { version: number; streamSeq: number }) => void;
  onExhausted?: (message: Extract<StreamMessage, { type: 'error' }>) => void;
  maxAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
}

export interface StreamRecoveryController {
  start: () => void;
  observeVersion: (version: number) => void;
  close: () => void;
}

export function createStreamRecovery(options: StreamRecoveryOptions): StreamRecoveryController {
  const maxAttempts = options.maxAttempts ?? MAX_RECOVERY_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? (() => 0);

  let closed = false;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let committedVersion = 0;
  let lastStreamSeq = 0;
  let recoveryAttempts = 0;
  let awaitingSnapshotReconnect = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const detach = () => {
    const current = unsubscribe;
    unsubscribe = null;
    current?.();
  };

  const connect = (gen: number, connectOptions?: OpenStreamOptions) => {
    if (closed || gen !== generation) return;
    detach();
    awaitingSnapshotReconnect = false;
    const isRecovery = connectOptions?.snapshotRecovery === true;
    const streamOptions: OpenStreamOptions = {
      ...(connectOptions ?? {}),
      onOpen: () => {
        if (closed || gen !== generation) return;
        if (isRecovery) {
          options.onSynced?.({
            version: committedVersion,
            streamSeq: Math.max(committedVersion, lastStreamSeq),
          });
        }
      },
    };
    const closeStream = options.openStream(
      options.gameId,
      (message) => {
        if (closed || gen !== generation) return;
        if (message.type === 'error' && message.message === SNAPSHOT_REQUIRED) {
          handleSnapshotRequired(message);
          return;
        }
        if (message.type !== 'error') {
          recoveryAttempts = 0;
          if (message.id > lastStreamSeq) lastStreamSeq = message.id;
        }
        options.onMessage(message);
      },
      connectOptions === undefined ? undefined : streamOptions,
    );
    if (closed || gen !== generation) {
      closeStream();
      return;
    }
    unsubscribe = closeStream;
  };

  const scheduleRecovery = () => {
    recoveryAttempts += 1;
    const attempt = recoveryAttempts;
    const nextGen = ++generation;

    const runRecovery = async () => {
      if (closed || nextGen !== generation) return;
      let snapshotVersion: number | null = null;
      try {
        snapshotVersion = await options.loadSnapshot();
      } catch {
        snapshotVersion = null;
      }
      if (closed || nextGen !== generation) return;
      if (snapshotVersion === null) {
        awaitingSnapshotReconnect = true;
        return;
      }
      if (snapshotVersion > committedVersion) committedVersion = snapshotVersion;
      const after = Math.max(committedVersion, lastStreamSeq);
      connect(nextGen, {
        after,
        snapshotVersion: committedVersion,
        snapshotRecovery: true,
      });
    };

    const delay = retryDelayMs(attempt);
    if (delay > 0) {
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void runRecovery();
      }, delay);
    } else {
      void runRecovery();
    }
  };

  const handleSnapshotRequired = (message: Extract<StreamMessage, { type: 'error' }>) => {
    clearTimer();
    detach();
    options.onMessage(message);

    if (
      message.resumeAfter !== undefined &&
      Number.isSafeInteger(message.resumeAfter) &&
      message.resumeAfter > lastStreamSeq
    ) {
      lastStreamSeq = message.resumeAfter;
    }

    if (recoveryAttempts >= maxAttempts) {
      awaitingSnapshotReconnect = false;
      options.onExhausted?.(message);
      return;
    }

    scheduleRecovery();
  };

  return {
    start() {
      if (closed) return;
      clearTimer();
      const gen = ++generation;
      connect(gen);
    },
    observeVersion(version: number) {
      if (closed || !Number.isSafeInteger(version) || version < 0) return;
      if (version > committedVersion) committedVersion = version;
      if (awaitingSnapshotReconnect && unsubscribe === null && recoveryAttempts <= maxAttempts) {
        const nextGen = ++generation;
        const after = Math.max(committedVersion, lastStreamSeq);
        connect(nextGen, {
          after,
          snapshotVersion: committedVersion,
          snapshotRecovery: true,
        });
      }
    },
    close() {
      if (closed) return;
      closed = true;
      generation += 1;
      awaitingSnapshotReconnect = false;
      clearTimer();
      detach();
    },
  };
}

export interface StreamHooks {
  observeVersion: (version: number) => void;
  latestVersion: (gameId: string) => number | null;
  closeStream: () => void;
}

export const NOOP_STREAM_HOOKS: StreamHooks = {
  observeVersion: () => undefined,
  latestVersion: () => null,
  closeStream: () => undefined,
};

/** 绑定对局流订阅、超窗快照恢复、轮询驱动与换局重置。 */
export function useStreamSession({
  api,
  gameId,
  replayReady,
  loadSnapshot,
  acceptMessage,
}: {
  api: Pick<ApiClient, 'openStream'>;
  gameId: string;
  replayReady: boolean;
  loadSnapshot: () => Promise<number | null>;
  acceptMessage?: (message: StreamMessage) => boolean;
}) {
  const [stream, setStream] = useState<StreamState>(initialStreamState);
  const recoveryRef = useRef<StreamRecoveryController | null>(null);
  const versionRef = useRef<{ gameId: string; version: number | null }>({ gameId, version: null });
  const previousGameId = useRef(gameId);
  const pendingFaults = useRef<Array<() => void>>([]);
  const acceptRef = useRef(acceptMessage);
  acceptRef.current = acceptMessage;

  useEffect(() => {
    if (previousGameId.current !== gameId) {
      previousGameId.current = gameId;
      versionRef.current = { gameId, version: null };
      setStream(initialStreamState);
    }
    if (replayReady) return;
    const deliver = (message: StreamMessage) => {
      if (acceptRef.current && !acceptRef.current(message)) return;
      setStream((previous) => {
        // 恢复时服务端只补门槛事件的计数。快照已覆盖的发言不能再上台，
        // 也不能用较早的告警序号覆盖当前草稿和恢复位置。
        if (
          message.type === 'degraded' &&
          message.consecutive !== undefined &&
          message.id <= previous.committedVersion &&
          message.consecutive >= 3
        ) {
          return markUnstable(previous, message.consecutive);
        }
        const next = streamReducer(previous, message, Date.now());
        return message.type === 'degraded' ? markUnstable(next, message.consecutive ?? 0) : next;
      });
    };
    const recovery = createStreamRecovery({
      gameId,
      openStream: (id, onMessage, options) => api.openStream(id, onMessage, options),
      loadSnapshot,
      onMessage: (message) => {
        // 首次投影与事件流并行。身份未确认前，连通用的连续故障提醒也可能泄露私密行动。
        if (
          message.type === 'degraded' &&
          acceptRef.current &&
          versionRef.current.version === null
        ) {
          pendingFaults.current.push(() => deliver(message));
          return;
        }
        deliver(message);
      },
      onSynced: (cursor) => setStream((previous) => markStreamSynced(previous, cursor)),
    });
    recoveryRef.current = recovery;
    recovery.start();
    void loadSnapshot();
    const timer = setInterval(() => void loadSnapshot(), 150);
    return () => {
      pendingFaults.current = [];
      recovery.close();
      if (recoveryRef.current === recovery) recoveryRef.current = null;
      clearInterval(timer);
    };
  }, [api, gameId, loadSnapshot, replayReady]);

  const observeVersion = useCallback((version: number) => {
    versionRef.current = { gameId: previousGameId.current, version };
    for (const deliver of pendingFaults.current.splice(0)) deliver();
    setStream((previous) => reconcileStreamWithVersion(previous, version));
    recoveryRef.current?.observeVersion(version);
  }, []);

  const latestVersion = useCallback(
    (currentGameId: string) =>
      versionRef.current.gameId === currentGameId ? versionRef.current.version : null,
    [],
  );

  const closeStream = useCallback(() => {
    pendingFaults.current = [];
    recoveryRef.current?.close();
  }, []);

  return { stream, observeVersion, latestVersion, closeStream };
}
