import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

import { restoreBoardFocus } from '../board-focus';
import { expressionForPublicState } from '../characters/expression';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { BEFORE_STAGE_HIDE } from '../use-history-origin';
import type { Announcement } from '../voice';
import { CharacterAvatar, CharacterPortrait } from './CharacterAvatar';

/** 只滚动播报区。局部响应同步提示或按键时，不把展开键和菜单带走。 */
function showPart(stage: HTMLElement, part: Element, end = false) {
  const top = stage.getBoundingClientRect().top + stage.clientTop;
  const rect = part.getBoundingClientRect();
  const before = rect.top - top;
  const after = rect.bottom - top - stage.clientHeight;
  if (before >= 0 && after <= 0) return;
  const alignBottom = rect.height > stage.clientHeight ? end : after > 0;
  stage.scrollTop += alignBottom ? after : before;
}

/** 舞台消失前保存阅读位置。只恢复舞台内的焦点，保留已经转入对话框和输入区的焦点。 */
function trackStage(stage: HTMLElement | null) {
  if (!stage) return;
  // 聚焦之后才收到同步提示时，浏览器不会再替按钮滚动。
  const keepControl = () => {
    if (stage.scrollHeight <= stage.clientHeight) return;
    const active = stage.querySelector('.galgame-stage__toolbar button:focus-visible');
    if (active) showPart(stage, active);
  };
  stage.addEventListener('focusin', keepControl);
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(keepControl);
  resize?.observe(stage);
  const body = stage.querySelector('.galgame-stage__body');
  if (body) resize?.observe(body);
  return () => {
    stage.removeEventListener('focusin', keepControl);
    resize?.disconnect();
    stage.dispatchEvent(new Event(BEFORE_STAGE_HIDE, { bubbles: true }));
    if (!stage.contains(document.activeElement)) return;
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return;
      restoreBoardFocus(
        document.querySelector(
          '.galgame-stage__surface, .galgame-stage--streaming .galgame-stage__text, .voice-muted-bar button',
        ),
        'menu',
      );
    });
  };
}

/** WebKit 不会把推进按钮内的滚动正文列为 Tab 停靠点。直接在按钮上读，不嵌套控件。 */
function readSpeech(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing ||
    event.keyCode === 229 ||
    !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
  )
    return;
  const text =
    event.currentTarget.querySelector<HTMLElement>('.galgame-stage__text') ?? event.currentTarget;
  const stage = text.closest<HTMLElement>('.galgame-stage');
  // 短句由舞台接管，避免原生翻页在下一次 Home / End 定位后继续滚动。
  const scroller = text.scrollHeight > text.clientHeight ? text : stage;
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight) return;
  event.preventDefault();
  if (event.key === 'Home' || event.key === 'End') {
    const end = event.key === 'End';
    text.scrollTop = end ? text.scrollHeight : 0;
    if (stage && stage.scrollHeight > stage.clientHeight) return showPart(stage, text, end);
  } else {
    const line = parseFloat(getComputedStyle(text).lineHeight);
    const distance = event.key.startsWith('Page')
      ? Math.max(line, scroller.clientHeight - line)
      : line;
    scroller.scrollTop += event.key.endsWith('Up') ? -distance : distance;
  }
  if (scroller === stage) return;
  // 舞台本身可能高于横屏剩下的空间，按键时把正文带到眼前。
  text.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

/** 实时 SSE 流式台词（AI 正在逐字生成但尚未提交为正式事件，UI-3）。 */
export interface LiveStreamLine {
  seat: number;
  text: string;
}

/**
 * 真 Galgame 立绘舞台呈现层（RFC-033 §2.4 / AC-7 / AC-8）。
 *
 * - 绝不误标 `role="dialog"`，使用语义 `role="region"`（A11Y-4）；
 * - 推进交互面使用原生语义 `<button type="button">`（内部仅含 phrasing 元素）且与快捷工具栏并列，
 *   绝不嵌套交互控件（A11Y-4）；
 * - 空闲且收到 SSE `speaking` 增量时直接渲染角色立绘 + 名牌 + 逐字流式正文（UI-3）；
 * - 遵守 `prefers-reduced-motion`，立绘与头像失败时平滑降级。
 */
export function GalgameStage({
  current,
  highlighted = false,
  queueLength,
  preparing,
  audioBlocked,
  autoAdvance,
  phase,
  phaseHint,
  characters,
  thinkingSeat = null,
  liveStream = null,
  selfExposedSeat = null,
  onAdvance,
  onSkipRound,
  onResumeBlocked,
  onMuteToggle,
  onAutoAdvanceToggle,
}: {
  current: Announcement | null;
  highlighted?: boolean;
  queueLength: number;
  preparing: boolean;
  audioBlocked: boolean;
  autoAdvance: boolean;
  /** 当前公开阶段（仅用于公开表情差分映射，SEC-5）。 */
  phase?: string;
  phaseHint?: string;
  characters?: CharacterAssignment;
  thinkingSeat?: number | null;
  liveStream?: LiveStreamLine | null;
  /** 最近公开自曝的席位号（仅来自公开 SELF_EXPOSE 事件）。 */
  selfExposedSeat?: number | null;
  onAdvance: () => void;
  onSkipRound: () => void;
  onResumeBlocked: () => void;
  onMuteToggle?: () => void;
  onAutoAdvanceToggle?: () => void;
}) {
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    // 逐字到达时保留阅读位置。正式切到下一句，从新句开头读。
    if (words.current) words.current.scrollTop = 0;
  }, [current?.seq]);

  if (current === null) {
    if (liveStream !== null && liveStream.text.length > 0) {
      const liveProfile = characterForSeat(characters, liveStream.seat);
      const liveExpression = expressionForPublicState({
        phase: phase ?? 'DAY_SPEECH',
        isSelfExpose: selfExposedSeat === liveStream.seat,
      });
      return (
        <section
          key="streaming"
          ref={trackStage}
          className="galgame-stage galgame-stage--streaming voice-stage"
          role="region"
          aria-label="当前发言"
          data-char={liveProfile.id}
        >
          <div className="galgame-stage__body">
            <span className="galgame-stage__portrait-slot" key={liveStream.seat}>
              <CharacterPortrait
                seat={liveStream.seat}
                character={liveProfile}
                expression={liveExpression}
              />
            </span>
            <span className="galgame-stage__textbox">
              <span className="galgame-stage__header">
                <span
                  className="galgame-stage__nameplate voice-stage__speaker"
                  data-char={liveProfile.id}
                >
                  <strong>{liveStream.seat}号</strong>
                  <span aria-hidden="true"> · </span>
                  <span>{liveProfile.name}</span>
                </span>
                <span className="galgame-stage__kind">实时发言</span>
                <span className="galgame-stage__wave" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </span>
              <span
                className={lineStyle(liveStream.text)}
                aria-live="polite"
                tabIndex={0}
                onKeyDown={readSpeech}
              >
                {liveStream.text}
                <span className="galgame-stage__stream-caret" aria-hidden="true">
                  ▍
                </span>
              </span>
              <span className="galgame-stage__hint voice-stage__hint">AI 正在逐字生成发言…</span>
            </span>
          </div>
          {onAutoAdvanceToggle === undefined && onMuteToggle === undefined ? null : (
            <div className="galgame-stage__toolbar" role="toolbar" aria-label="播报控制">
              {onAutoAdvanceToggle === undefined ? null : (
                <button
                  type="button"
                  className={`button${autoAdvance ? ' button--selected' : ''}`}
                  aria-pressed={autoAdvance}
                  onClick={onAutoAdvanceToggle}
                >
                  {autoAdvance ? '自动推进' : '手动推进'}
                </button>
              )}
              {onMuteToggle === undefined ? null : (
                <button type="button" className="button" onClick={onMuteToggle}>
                  静音
                </button>
              )}
            </div>
          )}
        </section>
      );
    }

    const thinkingProfile =
      thinkingSeat === null ? null : characterForSeat(characters, thinkingSeat);
    if (thinkingProfile !== null && thinkingSeat !== null) {
      return (
        <section
          className="galgame-stage galgame-stage--thinking voice-stage voice-stage--idle"
          aria-label="当前思考"
          data-char={thinkingProfile.id}
        >
          <CharacterAvatar seat={thinkingSeat} character={thinkingProfile} size="sm" speaking />
          <div className="galgame-stage__cloud" role="status" aria-live="polite">
            <span className="galgame-stage__cloud-title">
              💭 {thinkingSeat}号 · {thinkingProfile.name}
            </span>
            <span className="galgame-stage__cloud-body">正在组织思路…</span>
          </div>
          {phaseHint === undefined || phaseHint.trim() === '' ? null : (
            <span className="voice-stage__idle-text">{phaseHint}</span>
          )}
        </section>
      );
    }
    if (phaseHint === undefined || phaseHint.trim() === '') return null;
    return (
      <section className="voice-stage voice-stage--idle" aria-label="阶段提示">
        <span className="voice-stage__idle-label">当前阶段</span>
        <p className="voice-stage__idle-text">{phaseHint}</p>
      </section>
    );
  }

  const profile = characterForSeat(characters, current.seat);
  const stageBadge =
    current.label ??
    (current.kind === 'last-words'
      ? '遗言'
      : current.kind === 'wolf-chat'
        ? '狼队讨论'
        : '公开发言');
  const expression = expressionForPublicState({
    phase: phase ?? 'DAY_SPEECH',
    isLastWords: current.kind === 'last-words',
    isSheriffSpeech:
      stageBadge === '竞选发言' || stageBadge === '警长归票发言' || stageBadge === 'PK 发言',
    isSelfExpose: selfExposedSeat === current.seat,
  });

  return (
    <section
      key="playback"
      className="galgame-stage voice-stage"
      role="region"
      aria-label="当前发言"
      data-char={profile.id}
      data-seq={current.seq}
      aria-current={highlighted || undefined}
      ref={trackStage}
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          document.querySelector('[data-dialog-layer]')
        )
          return;
        event.stopPropagation();
        // 选字时将 Esc 的默认行为留给输入法。
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (!event.repeat) onAdvance();
      }}
    >
      <button
        type="button"
        className="galgame-stage__body galgame-stage__surface"
        aria-label={
          audioBlocked
            ? '当前发言台词，点击或按 Enter 开启声音'
            : '当前发言台词，点击或按 Enter 继续'
        }
        onClick={() => {
          if (audioBlocked) {
            onResumeBlocked();
            return;
          }
          onAdvance();
        }}
        aria-keyshortcuts="ArrowUp ArrowDown PageUp PageDown Home End"
        onKeyDown={(event) => {
          readSpeech(event);
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (audioBlocked) onResumeBlocked();
          else onAdvance();
        }}
      >
        <span className="galgame-stage__portrait-slot" key={current.seat}>
          <CharacterPortrait seat={current.seat} character={profile} expression={expression} />
        </span>
        <span className="galgame-stage__textbox">
          <span className="galgame-stage__header">
            <span className="galgame-stage__nameplate voice-stage__speaker" data-char={profile.id}>
              <strong>{current.seat}号</strong>
              <span aria-hidden="true"> · </span>
              <span>{profile.name}</span>
            </span>
            <span className="galgame-stage__kind">{stageBadge}</span>
            <span
              className={`galgame-stage__wave${preparing || audioBlocked ? ' galgame-stage__wave--paused' : ''}`}
              aria-hidden="true"
            >
              <i />
              <i />
              <i />
              <i />
            </span>
          </span>
          <span ref={words} className={lineStyle(current.text)} aria-live="polite">
            {current.text}
            <span className="galgame-stage__cursor" aria-hidden="true">
              ▾
            </span>
          </span>
          <span className="galgame-stage__hint voice-stage__hint">
            {audioBlocked
              ? '浏览器拦截了自动播放 · 点击 / Enter 开启声音 · '
              : preparing
                ? '正在准备声音… · '
                : '播放中 · '}
            还有 {queueLength} 条 · 点击 / Enter 继续
          </span>
        </span>
      </button>

      <div className="galgame-stage__toolbar" role="toolbar" aria-label="播报控制">
        {audioBlocked ? (
          <button type="button" className="button button--primary" onClick={onResumeBlocked}>
            点击开启声音
          </button>
        ) : (
          <button type="button" className="button button--primary" onClick={onAdvance}>
            下一条
          </button>
        )}
        <button type="button" className="button" onClick={onSkipRound}>
          快进本轮
        </button>
        {onAutoAdvanceToggle === undefined ? null : (
          <button
            type="button"
            className={`button${autoAdvance ? ' button--selected' : ''}`}
            aria-pressed={autoAdvance}
            onClick={onAutoAdvanceToggle}
          >
            {autoAdvance ? '自动推进' : '手动推进'}
          </button>
        )}
        {onMuteToggle === undefined ? null : (
          <button type="button" className="button" onClick={onMuteToggle}>
            静音
          </button>
        )}
      </div>
    </section>
  );
}

function lineStyle(text: string) {
  return (
    'galgame-stage__text voice-stage__text' + (text.length > 22 ? ' galgame-stage__text--long' : '')
  );
}
