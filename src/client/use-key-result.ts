import { useLayoutEffect, useState } from 'react';
import type { ProjectedContext } from '@shared/project';
import { firstResultSeq, latestKeyResult, nightResult } from './key-result';

export function useKeyResult(gameId: string, view: ProjectedContext | null) {
  const [progress, setProgress] = useState<{ gameId: string; from: number } | null>(null);
  const saved = progress?.gameId === gameId ? progress.from : undefined;
  const from = saved ?? (view ? firstResultSeq(view.publicEvents, view.day) : 0);
  // 固定首次接入的位置。确认前若收到后续轮询，上一批尚未读的出局消息仍在范围内。
  useLayoutEffect(() => {
    if (view && saved === undefined) setProgress({ gameId, from });
  }, [view, saved, gameId, from]);
  const result =
    view &&
    (latestKeyResult(
      view.publicEvents.filter((e) => e.seq >= from),
      view.day,
    ) ??
      (from === 0 && (view.phase === 'NIGHT' || view.phase === 'NIGHT_WOLF_CHAT') && view.day === 1
        ? nightResult(0, view.day)
        : null));
  function dismiss() {
    if (result) setProgress({ gameId, from: result.seq + 1 });
  }
  return { result, dismiss };
}
