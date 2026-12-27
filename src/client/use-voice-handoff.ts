import { useCallback, useMemo, useState } from 'react';

import type { ProjectedContext } from '@shared/project';

import { announcementsFrom, type Announcement } from './voice';

/**
 * 同一份投影可能同时带来最后一句发言和新选票。不能等舞台的 effect 启动后
 * 才阻塞操作，否则中间那次渲染已经发出 ready。舞台每次清空时告知已处理的
 * 序号。首次挂载和重新开声以前的台词均属历史，不补播。
 */
export function useVoiceHandoff(display: ProjectedContext | null, gameId?: string) {
  const [enabled, setEnabled] = useState(true);
  const [spoken, setCurrent] = useState<Announcement | null>(null);
  const [idleThrough, setIdleThrough] = useState<number | null>(null);
  const announcements = useMemo(
    () =>
      display === null || !enabled ? [] : announcementsFrom(display, display.self.seat, gameId),
    [display, enabled, gameId],
  );
  const current =
    enabled && spoken && announcements.some((line) => line.seq === spoken.seq) ? spoken : null;
  const pendingCount = current ? announcements.filter((line) => line.seq > current.seq).length : 0;
  const onActiveChange = useCallback((active: boolean, through?: number) => {
    if (!active) setIdleThrough(through ?? null);
  }, []);
  const latest = announcements.at(-1)?.seq ?? 0;
  // 首句尚未挂上舞台时，先界定历史的截止位置。避免提醒先出现、被播报撤下再出现。
  const historyBefore =
    current?.seq ??
    (idleThrough !== null && latest > idleThrough
      ? announcements.find((line) => line.seq > idleThrough)?.seq
      : undefined);
  const active = enabled && (current !== null || (idleThrough !== null && latest > idleThrough));
  // 狼聊和狼票与播报并行，不能用转入日间选票时的等待去暂停它们的独立时限。
  const parallelWolfAction =
    display?.pending === 'chat' ||
    display?.pending === 'wolf-vote' ||
    display?.pending === 'wolf-runoff' ||
    display?.wolfVoteOpen === true;
  const blocksTurn = active && !parallelWolfAction;
  return {
    enabled,
    setEnabled,
    current,
    pendingCount,
    historyBefore,
    setCurrent,
    announcements,
    onActiveChange,
    active,
    blocksTurn,
  };
}
