import { type ReactNode, useEffect, useRef } from 'react';

import type { ProjectedContext } from '@shared/project';

import type { ApiClient, GameViewResponse } from '../api';
import { LIVE_STREAM_LINE_ID, phaseHintOf } from '../app-helpers';
import type { CharacterAssignment } from '../characters/roster';
import type { buildBoard } from '../game-state';
import type { useVoiceHandoff } from '../use-voice-handoff';
import type { LiveStreamLine } from './GalgameStage';
import { SpeechFeed, type SpeechLine } from './SpeechFeed';
import type { PanelEntry } from './EventPanel';
import { Journal } from './Journal';
import { VoiceStage } from './VoiceStage';

/**
 * 中央剧场舞台列（RFC-033 §2.4）：
 *
 * - 主区域为半身立绘舞台（`VoiceStage` 驱动）；语音关闭时提供一键开声条；
 * - 右侧手账保留历史记录；正在舞台聚焦播报的那一条 `seq` 严禁在记录区重复展示（AC-7）。
 */
export function GameStageColumn({
  identityOpen,
  panelEntries,
  onJump,
  children,
  gameId,
  api,
  view,
  display,
  board,
  characters,
  lines,
  wolfLines,
  wolfActive,
  jump,
  onReadHistory,
  thinkingSeat,
  liveStream = null,
  streamError,
  voice,
  autoAdvance,
  onAutoAdvanceChange,
}: {
  identityOpen: boolean;
  panelEntries: PanelEntry[];
  onJump: (seq: number) => void;
  children: ReactNode;
  gameId: string;
  api: ApiClient;
  view: GameViewResponse;
  display: ProjectedContext;
  board: ReturnType<typeof buildBoard>;
  characters: CharacterAssignment;
  lines: SpeechLine[];
  wolfLines: SpeechLine[];
  wolfActive: boolean;
  jump: { seq: number } | null;
  onReadHistory: () => void;
  thinkingSeat: number | null;
  liveStream?: LiveStreamLine | null;
  streamError: boolean;
  voice: ReturnType<typeof useVoiceHandoff>;
  autoAdvance: boolean;
  onAutoAdvanceChange: (enabled: boolean) => void;
}) {
  // AC-7：正在舞台播报（已提交或实时流式）的当前发言不在下方历史记录区重复渲染，
  // 播完/跳过后平滑入 Log；静音模式下由 SpeechFeed 直接呈现流式正文。
  const { enabled: voiceOn, current: voiceCurrent, historyBefore } = voice;
  const stageHasLiveStream = voiceOn && voiceCurrent === null && liveStream !== null;
  const column = useRef<HTMLDivElement>(null);
  // 同一句只显示一处。主动查阅已公开、排队中的原话，不改变播报位置。
  const visibleLines =
    historyBefore !== undefined
      ? lines.filter(
          (line) => line.id < historyBefore || (line.id === jump?.seq && line.id > historyBefore),
        )
      : stageHasLiveStream
        ? lines.filter((line) => line.id !== LIVE_STREAM_LINE_ID)
        : lines;
  const visibleWolfLines =
    historyBefore === undefined ? wolfLines : wolfLines.filter((line) => line.id < historyBefore);
  const lastExpose = [...display.publicEvents]
    .reverse()
    .find((event) => event.type === 'SELF_EXPOSE');
  const selfExposedSeat =
    lastExpose === undefined ? null : ((lastExpose.payload as { seat?: number }).seat ?? null);

  useEffect(() => {
    if (!jump) return;
    // 等菜单交还焦点。后续轮询和队列推进都不能再次把读者拉回来。
    queueMicrotask(() => {
      const stage = column.current?.querySelector<HTMLElement>(
        '.galgame-stage[aria-current="true"]',
      );
      if (!stage || stage.closest('[inert]') || document.querySelector('[data-dialog-layer]'))
        return;
      const text = stage.querySelector<HTMLElement>('.voice-stage__text');
      if (text) text.scrollTop = 0;
      stage.querySelector<HTMLButtonElement>('.galgame-stage__surface')?.focus();
    });
  }, [jump]);

  return (
    <div
      className="app__stage-col"
      ref={column}
      onFocusCapture={(event) => {
        // 桌面回到牌桌或手账、手机回到已展开的手账，都要先让开焦点位置。
        if (identityOpen && !event.target.closest('.journal__open')) onReadHistory();
      }}
    >
      <div className={voiceOn ? 'playfield' : 'playfield playfield--muted'}>
        <div className="stage-space">
          {voiceOn ? (
            <VoiceStage
              gameId={gameId}
              api={api}
              announcements={voice.announcements}
              highlightSeq={jump?.seq ?? null}
              phase={display.phase}
              phaseHint={phaseHintOf(display, board)}
              autoAdvance={autoAdvance}
              ttsEnabled={view.voiceTts === true}
              offlineDemo={view.ai?.mode !== 'model'}
              characters={characters}
              thinkingSeat={thinkingSeat}
              liveStream={liveStream}
              selfExposedSeat={selfExposedSeat}
              onMuteToggle={() => voice.setEnabled(false)}
              onAutoAdvanceToggle={() => onAutoAdvanceChange(!autoAdvance)}
              onActiveChange={voice.onActiveChange}
              onCurrentChange={voice.setCurrent}
            />
          ) : (
            <div className="voice-muted-bar" role="region" aria-label="语音已静音">
              <span className="voice-muted-bar__text">语音已静音 · 纯文字讨论流模式</span>
              <button type="button" className="button" onClick={() => voice.setEnabled(true)}>
                开启语音
              </button>
            </div>
          )}
        </div>
        {children}
      </div>
      <Journal
        identityOpen={identityOpen}
        onRead={onReadHistory}
        panelEntries={panelEntries}
        thinkingSeat={thinkingSeat}
        streamError={streamError}
        stageSeq={voice.historyBefore}
        gameId={gameId}
        display={display}
        jump={jump}
        onJump={onJump}
      >
        <SpeechFeed
          lines={visibleLines}
          wolfLines={visibleWolfLines}
          wolfActive={wolfActive}
          spectator={!view.view.self.alive}
          jump={jump}
          onRead={onReadHistory}
          thinkingSeat={thinkingSeat}
          streamError={streamError}
          characters={characters}
        />
      </Journal>
    </div>
  );
}
