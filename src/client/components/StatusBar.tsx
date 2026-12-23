import type { SheriffBadgeState } from '@shared/domain';
import type { AiMode } from '@shared/api';
import { dayLabel, phaseLabel } from '@shared/phase-labels';

import { countdownText, isSheriffElectionPhase } from '../game-state';

/**
 * 顶部状态条（RFC-012 §2.1 / AC-1 / AC-14；RFC-022 警长；RFC-033 移动端身份快速展开）。
 *
 * 倒计时视觉上每秒更新（醒目），但读屏不每秒播报：`aria-live` 关闭，
 * 由 App 的阶段播报负责。
 */
export function StatusBar({
  day,
  phase,
  aliveCount,
  remaining,
  speakingSeat,
  playback,
  electionFailed,
  sheriffSeat,
  badge,
  warned,
  aiMode,
  aiModel,
  roleLabel,
  hasChecks,
  idCardOpen,
  onToggleIdCard,
}: {
  day: number;
  phase: string;
  aliveCount: number;
  remaining: number | null;
  speakingSeat: number | null;
  playback?: string | undefined;
  electionFailed?: boolean;
  /** 竞选结束前和流选后都可能为 null，需结合当前阶段和公开事件。 */
  sheriffSeat?: number | null | undefined;
  badge?: SheriffBadgeState | undefined;
  warned?: boolean;
  aiMode?: AiMode | undefined;
  aiModel?: string | null | undefined;
  /** 当前玩家身份展示标签（仅用于移动端顶栏快捷徽章，源自 ROLE_LABELS）。 */
  roleLabel?: string | undefined;
  hasChecks?: boolean;
  /** 移动端身份卡展开态。 */
  idCardOpen?: boolean | undefined;
  onToggleIdCard?: ((button: HTMLButtonElement) => void) | undefined;
}) {
  return (
    <header className={warned ? 'status status--warning' : 'status'} aria-label="对局状态">
      <h1 className="status__title">Howl</h1>
      {warned ? (
        <p className="status__warning" role="status">
          模型连续 3 次回复无效，系统用短句补位。
        </p>
      ) : null}
      <dl className="status__facts">
        <div>
          <dt>进程</dt>
          <dd>{dayLabel(day, phase)}</dd>
        </div>
        <div>
          <dt>阶段</dt>
          <dd>{phaseLabel(phase)}</dd>
        </div>
        <div>
          <dt>存活</dt>
          <dd>{aliveCount} 人</dd>
        </div>
        <div>
          <dt>轮次</dt>
          <dd>
            {playback ??
              (speakingSeat === null
                ? '等待'
                : phase === 'DAY_LAST_WORDS'
                  ? `${speakingSeat} 号遗言`
                  : `${speakingSeat} 号发言`)}
          </dd>
        </div>
        <div className="status__badge">
          <dt>警长</dt>
          <dd>{sheriffText(sheriffSeat, badge, day, phase, electionFailed)}</dd>
        </div>
        <div className="status__mode">
          <dt>模式</dt>
          <dd key={aiModeText(aiMode, aiModel)} ref={focusWhenScrollable}>
            {aiModeText(aiMode, aiModel)}
          </dd>
        </div>
      </dl>
      <div className="status__right">
        {onToggleIdCard === undefined ? null : (
          <button
            type="button"
            className={`button status__id-btn${idCardOpen === true ? ' button--selected' : ''}`}
            aria-expanded={idCardOpen === true}
            aria-controls="player-idcard-panel"
            onClick={(event) => onToggleIdCard(event.currentTarget)}
          >
            {roleLabel === undefined ? '我的身份' : `我的身份 · ${roleLabel}`}
            {hasChecks ? ' · 查验结果' : ''}
          </button>
        )}
        {remaining === null ? null : (
          <p className="status__timer" role="timer" aria-live="off">
            {countdownText(remaining)}
          </p>
        )}
      </div>
    </header>
  );
}

/** 对局内持续可见：这是真实模型（具体模型名）还是在看离线脚本。 */
export function aiModeText(aiMode: AiMode | undefined, aiModel: string | null | undefined): string {
  if (aiMode === 'model') return `真实大模型 · ${aiModel ?? '未知模型'}`;
  if (aiMode === 'scripted') return '离线演示（脚本）';
  return '未知';
}

/** 警长一栏的文案：既是「谁」，也是 1.5 票的可见说明（RFC-022 §3.1 / §7）。 */
export function sheriffText(
  sheriffSeat: number | null | undefined,
  badge: SheriffBadgeState | undefined,
  day?: number,
  phase = '',
  failed = false,
): string {
  if (badge === 'destroyed') return '警徽已撕';
  if (phase === 'DAY_BADGE_TRANSFER') {
    return typeof sheriffSeat === 'number' ? `${sheriffSeat} 号移交中` : '警徽移交中';
  }
  if (typeof sheriffSeat === 'number') return `${sheriffSeat} 号（1.5 票）`;
  if (failed) return '本局无警长';
  if (isSheriffElectionPhase(phase)) return '竞选中';
  if (day === 1 && phase.startsWith('NIGHT')) return '尚未产生';
  return sheriffSeat === null ? '本局无警长' : '尚未产生';
}

// 仅在模型名超过一行且处于短屏时，允许键盘左右读完。正常长度不增加 Tab 停靠点。
function focusWhenScrollable(node: HTMLElement | null) {
  if (!node) return;
  const update = () => {
    if (node.scrollWidth > node.clientWidth) node.tabIndex = 0;
    else node.removeAttribute('tabindex');
  };
  update();
  if (typeof ResizeObserver === 'undefined') return;
  const resize = new ResizeObserver(update);
  resize.observe(node);
  return () => resize.disconnect();
}
