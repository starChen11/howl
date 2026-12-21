import { useLayoutEffect, useState } from 'react';
import type { ProjectedContext } from '@shared/project';
import { firstResultSeq, latestKeyResult, nightResult } from './key-result';

/** 保留到松键，包含关闭后焦点已回到遗言或下层菜单的时间。普通输入不拦截。 */
function useResultKeys() {
  useLayoutEffect(() => {
    const held = new Set<string>();
    const onKey = (event: KeyboardEvent) => {
      const key = event.key;
      if (key !== 'Enter' && key !== 'Escape' && key !== ' ') return;
      const above = document.querySelector('.result-modal[role="alertdialog"]');
      if (event.repeat && (held.has(key) || above)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (above) held.add(key);
      else held.delete(key);
    };
    const release = (event: KeyboardEvent) => {
      held.delete(event.key);
    };
    const reset = () => held.clear();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
}

export function useKeyResult(gameId: string, view: ProjectedContext | null) {
  useResultKeys();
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
