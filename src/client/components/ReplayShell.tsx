import { Suspense, lazy } from 'react';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ProjectedContext } from '@shared/project';
import type { ReplaySnapshot } from '@shared/replay';

const ReplayPage = lazy(() =>
  import('../pages/ReplayPage').then((m) => ({ default: m.ReplayPage })),
);

/** 复盘页懒加载外框（收敛 App.tsx 的已释放局 / 终局两处复用分支，符合 STYLE-6）。 */
export function ReplayShell({
  snapshot,
  playerSeat,
  voiceEnabled,
  voicePostmortemAudio,
  postmortem,
  loadPerspective,
  restarting,
  onRestart,
  error,
}: {
  snapshot: ReplaySnapshot;
  playerSeat?: number;
  voiceEnabled: boolean;
  voicePostmortemAudio: (seat: number, text: string) => Promise<Blob | null>;
  postmortem: (body: PostmortemRequest) => Promise<PostmortemResponse>;
  loadPerspective: (
    seat: number,
    seq: number,
  ) => Promise<{ seat: number; seq: number; view: ProjectedContext } | null>;
  restarting: boolean;
  onRestart: () => void;
  error: string | null;
}) {
  return (
    <Suspense
      fallback={
        <p className="loading-card" role="status">
          正在载入…
        </p>
      }
    >
      <ReplayPage
        key={snapshot.gameId}
        snapshot={snapshot}
        voiceEnabled={voiceEnabled}
        voicePostmortemAudio={voicePostmortemAudio}
        postmortem={postmortem}
        loadPerspective={loadPerspective}
        restarting={restarting}
        onRestart={onRestart}
        {...(playerSeat === undefined ? {} : { playerSeat })}
      />
      {error === null ? null : (
        <p className="app__error" role="alert">
          {error}
        </p>
      )}
    </Suspense>
  );
}
