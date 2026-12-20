import { dayLabel } from '@shared/phase-labels';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';

import { PostmortemPanel, type PostmortemEntry } from './PostmortemPanel';
import type { PostmortemVoiceAudio } from './postmortem-voice';

/**
 * 复盘底部台词条与唯一 `PostmortemPanel` 赛后拷问宿主（RFC-023 B5 / RFC-031 / RFC-034 / STYLE-6）。
 */
export function ReplayPostmortemBar({
  snapshot,
  current,
  postmortem,
  playerSeat,
  voiceEnabled,
  voicePostmortemAudio,
  postmortemStarted,
  postmortemVisible,
  onStartPostmortem,
  onTogglePostmortem,
  onEntries,
  onPrev,
  onNext,
}: {
  snapshot: ReplaySnapshot;
  current: TimelineEntry | undefined;
  postmortem?: (body: PostmortemRequest) => Promise<PostmortemResponse>;
  playerSeat?: number;
  voiceEnabled: boolean;
  voicePostmortemAudio?: PostmortemVoiceAudio;
  postmortemStarted: boolean;
  postmortemVisible: boolean;
  onStartPostmortem: () => void;
  onTogglePostmortem: (visible: boolean) => void;
  onEntries: (entries: PostmortemEntry[]) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <section
      className={`voice-stage replay-voice${postmortemStarted ? ' replay-voice--flow' : ''}`}
      aria-label="当前复盘台词"
    >
      {postmortemStarted && postmortem !== undefined && playerSeat !== undefined ? (
        <>
          {postmortemVisible ? (
            <div className="postmortem__actions">
              <button type="button" className="button" onClick={() => onTogglePostmortem(false)}>
                收起赛后拷问
              </button>
            </div>
          ) : (
            <div className="replay-voice__ask">
              <span className="voice-stage__speaker">赛后拷问</span>
              <p className="voice-stage__text">赛后拷问已开始，历史仍保留在页面上。</p>
              <div className="postmortem__actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => onTogglePostmortem(true)}
                >
                  继续拷问
                </button>
              </div>
            </div>
          )}
          <div hidden={!postmortemVisible}>
            <PostmortemPanel
              snapshot={snapshot}
              playerSeat={playerSeat}
              ask={postmortem}
              voiceEnabled={voiceEnabled}
              {...(voicePostmortemAudio === undefined ? {} : { voiceAudio: voicePostmortemAudio })}
              embedded
              onEntries={onEntries}
            />
          </div>
        </>
      ) : postmortem !== undefined && playerSeat !== undefined ? (
        <div className="replay-voice__ask">
          <span className="voice-stage__speaker">赛后拷问</span>
          <p className="voice-stage__text">身份已经公开。是否开始赛后拷问环节？</p>
          <div className="postmortem__actions">
            <button type="button" className="button button--primary" onClick={onStartPostmortem}>
              开始拷问
            </button>
          </div>
        </div>
      ) : current === undefined ? null : (
        <>
          <button type="button" className="button" onClick={onPrev}>
            上一条
          </button>
          <div className="voice-stage__line">
            <span className="voice-stage__speaker">
              {current.day === 0 ? '开局' : dayLabel(current.day, current.phase)}
            </span>
            <p className="voice-stage__text">{current.text}</p>
          </div>
          <button type="button" className="button" onClick={onNext}>
            下一条
          </button>
        </>
      )}
    </section>
  );
}
