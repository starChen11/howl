import type { ProjectedContext } from '@shared/project';

import type { ApiClient, GameViewResponse } from '../api';
import { phaseHintOf } from '../app-helpers';
import type { CharacterAssignment } from '../characters/roster';
import type { buildBoard } from '../game-state';
import { announcementsFrom, type Announcement } from '../voice';
import { SpeechFeed, type SpeechLine } from './SpeechFeed';
import { VoiceStage } from './VoiceStage';

/**
 * 中央剧场舞台列（RFC-033 §2.4）：
 *
 * - 上方为真 Galgame 半身立绘舞台（`VoiceStage` 驱动）；语音关闭时提供一键开声条；
 * - 下方为「讨论内容（Log）」历史记录流；正在舞台聚焦播报的那一条 `seq` 严禁在记录区重复展示（AC-7）。
 */
export function GameStageColumn({
  gameId,
  api,
  view,
  display,
  board,
  characters,
  lines,
  wolfLines,
  wolfActive,
  highlightSeq,
  thinkingSeat,
  streamError,
  voiceOn,
  autoAdvance,
  voiceCurrent,
  onVoiceActiveChange,
  onVoiceCurrentChange,
  onVoiceOnChange,
  onAutoAdvanceChange,
}: {
  gameId: string;
  api: ApiClient;
  view: GameViewResponse;
  display: ProjectedContext;
  board: ReturnType<typeof buildBoard>;
  characters: CharacterAssignment;
  lines: SpeechLine[];
  wolfLines: SpeechLine[];
  wolfActive: boolean;
  highlightSeq: number | null;
  thinkingSeat: number | null;
  streamError: boolean;
  voiceOn: boolean;
  autoAdvance: boolean;
  voiceCurrent: Announcement | null;
  onVoiceActiveChange: (active: boolean) => void;
  onVoiceCurrentChange: (current: Announcement | null) => void;
  onVoiceOnChange: (enabled: boolean) => void;
  onAutoAdvanceChange: (enabled: boolean) => void;
}) {
  // AC-7：正在舞台播报的当前 seq 不在下方历史记录区重复渲染，播完/跳过后平滑入 Log。
  const visibleLines =
    voiceCurrent === null ? lines : lines.filter((line) => line.id < voiceCurrent.seq);
  const visibleWolfLines =
    voiceCurrent === null ? wolfLines : wolfLines.filter((line) => line.id < voiceCurrent.seq);

  return (
    <div className="app__stage-col">
      {voiceOn ? (
        <VoiceStage
          gameId={gameId}
          api={api}
          announcements={announcementsFrom(display, display.self.seat)}
          phaseHint={phaseHintOf(display, board)}
          autoAdvance={autoAdvance}
          ttsEnabled={view.voiceTts === true}
          characters={characters}
          thinkingSeat={thinkingSeat}
          onMuteToggle={() => onVoiceOnChange(false)}
          onAutoAdvanceToggle={() => onAutoAdvanceChange(!autoAdvance)}
          onActiveChange={onVoiceActiveChange}
          onCurrentChange={onVoiceCurrentChange}
        />
      ) : (
        <div className="voice-muted-bar" role="region" aria-label="语音已静音">
          <span className="voice-muted-bar__text">语音已静音 · 纯文字讨论流模式</span>
          <button type="button" className="button" onClick={() => onVoiceOnChange(true)}>
            开启语音
          </button>
        </div>
      )}
      <SpeechFeed
        lines={visibleLines}
        wolfLines={visibleWolfLines}
        wolfActive={wolfActive}
        highlightSeq={highlightSeq}
        thinkingSeat={thinkingSeat}
        streamError={streamError}
        characters={characters}
        collapsible={voiceCurrent !== null}
      />
    </div>
  );
}
