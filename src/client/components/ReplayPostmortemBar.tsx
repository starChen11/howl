import { dayLabel } from '@shared/phase-labels';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import type { useReplayPostmortem } from '../use-replay-postmortem';

import { PostmortemPanel, type PostmortemEntry } from './PostmortemPanel';
import type { PostmortemVoiceAudio } from './postmortem-voice';

/** 顶栏和底部入口共享同一份拷问进度。收起后保留输入、语音和历史。 */
export function ReplayPostmortemBar({
  snapshot,
  current,
  postmortem,
  playerSeat,
  voiceEnabled,
  voicePostmortemAudio,
  session,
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
  session: ReturnType<typeof useReplayPostmortem>;
  onEntries: (entries: PostmortemEntry[]) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const { bar, started, visible, open, close } = session;
  return (
    <section
      ref={bar}
      className={`voice-stage replay-voice${visible ? ' replay-voice--flow' : ''}`}
      aria-label="当前复盘台词"
    >
      {postmortem !== undefined && playerSeat !== undefined ? (
        <>
          <div hidden={visible}>
            <div className="replay-voice__ask">
              <span className="voice-stage__speaker">赛后拷问</span>
              <p className="voice-stage__text">
                {started
                  ? '赛后拷问已开始，历史仍保留在页面上。'
                  : '身份已经公开。是否开始赛后拷问环节？'}
              </p>
              <div className="postmortem__actions">
                <button
                  type="button"
                  className="button button--primary"
                  aria-expanded={visible}
                  onClick={(event) => open(event.currentTarget)}
                >
                  {started ? '继续拷问' : '开始拷问'}
                </button>
              </div>
            </div>
          </div>
          {started ? (
            <div hidden={!visible}>
              <div className="postmortem__actions replay-voice__return">
                <button type="button" className="button" onClick={close}>
                  收起赛后拷问
                </button>
              </div>
              <PostmortemPanel
                snapshot={snapshot}
                playerSeat={playerSeat}
                ask={postmortem}
                voiceEnabled={voiceEnabled}
                {...(voicePostmortemAudio === undefined
                  ? {}
                  : { voiceAudio: voicePostmortemAudio })}
                embedded
                onEntries={onEntries}
              />
            </div>
          ) : null}
        </>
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
