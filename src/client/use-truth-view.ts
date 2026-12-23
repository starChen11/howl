import { useCallback, useEffect, useState } from 'react';

import type { TruthView } from '@shared/truth';

import type { ApiClient, GameViewResponse } from './api';
import {
  effectiveSheriffSeat,
  hasPendingSheriffChoice,
  lastWordsViewOf,
  shouldHideDeaths,
} from './game-state';
import { initialTruthState, toggleTruth } from './state/truth-view';

function canOpenTruth(response: GameViewResponse | null): boolean {
  if (!response) return false;
  const { view, truthAvailable } = response;
  if (
    view.self.alive ||
    view.pending !== null ||
    shouldHideDeaths(view) ||
    hasPendingSheriffChoice(view)
  )
    return false;
  if (truthAvailable !== undefined) return truthAvailable === true;

  // 旧响应不区分遗言后等待开枪与中毒无枪。无法确定时等遗言结束。
  if (effectiveSheriffSeat(view) === view.self.seat || view.knowledge.canShoot) return false;
  if (view.phase !== 'DAY_LAST_WORDS') return true;
  const words = lastWordsViewOf(view);
  if (!words) return false;
  return !words.seats.includes(view.self.seat) || (words.selfSpoken && view.self.role !== 'hunter');
}

/** 只在主动打开时请求一次。关闭或失去许可后，旧请求即使迟到也不能重新显示。 */
export function useTruthView(api: ApiClient, gameId: string, view: GameViewResponse | null) {
  const allowed = canOpenTruth(view);
  const [request, setRequest] = useState(initialTruthState);
  const [data, setData] = useState<TruthView | null>(null);
  const close = useCallback(() => {
    setRequest(initialTruthState);
    setData(null);
  }, []);

  useEffect(() => {
    if (!allowed || !request.enabled) {
      close();
      return;
    }
    let current = true;
    const receive = (next: TruthView | null) => {
      if (!current) return;
      if (next === null) close();
      else setData(next);
    };
    void api.truth(gameId).then(receive, () => receive(null));
    return () => {
      current = false;
    };
  }, [allowed, api, close, gameId, request.enabled]);

  const visible = allowed && request.enabled ? data : null;
  return {
    data: visible,
    close,
    controls: allowed
      ? {
          truthEnabled: visible !== null,
          loading: request.enabled && data === null,
          onToggleTruth: () => setRequest(toggleTruth),
        }
      : null,
  };
}
