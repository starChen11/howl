import type { ProjectedContext } from '@shared/project';

import type { GameViewResponse } from '../api';
import {
  canSelfExpose,
  currentNightWolfEvents,
  currentWolfVotes,
  speechCopyFor,
} from '../app-helpers';
import type { CharacterAssignment } from '../characters/roster';
import {
  buildBoard,
  hasCastSheriffVote,
  lastWordsViewOf,
  ownDayVote,
  ownWithdrawalDecision,
  sheriffElectionOf,
  sheriffOrderOptions,
} from '../game-state';
import { NightAction } from './NightAction';
import { SelfExposeButton } from './SelfExposeButton';
import {
  BadgeTransferPanel,
  SheriffOrderPicker,
  SheriffSignup,
  SheriffVoteInput,
  SheriffWithdraw,
} from './SheriffPanel';
import { ShootInput } from './ShootInput';
import { SpectatorBar } from './SpectatorBar';
import { SpeechInput } from './SpeechInput';
import { VoteInput, VoteReceipt } from './VoteInput';

export interface GameFooterProps {
  settlement?: { slow: boolean; note: string | null; retry: () => Promise<void> } | null;
  view: GameViewResponse;
  display: ProjectedContext;
  board: ReturnType<typeof buildBoard>;
  characters: CharacterAssignment;
  sheriffSeat: number | null;
  remaining: number | null;
  voiceActive: boolean;
  turnBlocked: boolean;
  truthEnabled: boolean;
  onToggleTruth: () => void;
  wolfTarget: number | null;
  onWolfTargetChange: (target: number | null) => void;
  onDraft: (text: string) => void;
  onSubmitAction: (action: Record<string, unknown>) => Promise<void>;
  onExpose: () => Promise<void>;
}

/**
 * 对局底部玩家行动区装配（RFC-032 / RFC-033）。
 *
 * Galgame 语音舞台已迁至中央舞台列，真相视图已迁至独立模态抽屉 `TruthModal`；
 * 底部专注承载发言、带头像两步决策面板、观战条与紧凑自曝入口。
 */
export function GameFooter({
  settlement,
  view,
  display,
  board,
  characters,
  sheriffSeat,
  remaining,
  voiceActive,
  turnBlocked,
  truthEnabled,
  onToggleTruth,
  wolfTarget,
  onWolfTargetChange,
  onDraft,
  onSubmitAction,
  onExpose,
}: GameFooterProps) {
  const ctx = view.view;
  const selfSeat = ctx.self.seat;
  const election = sheriffElectionOf(display);
  const orderOptions = sheriffOrderOptions(display);
  const badgeTransferMine =
    ctx.phase === 'DAY_BADGE_TRANSFER' && sheriffSeat === selfSeat && !ctx.self.alive;
  const orderMine = ctx.phase === 'DAY_SHERIFF_ORDER' && sheriffSeat === selfSeat && ctx.self.alive;
  const withdrawalDecision = ownWithdrawalDecision(ctx);
  const castSheriffVote = hasCastSheriffVote(ctx);
  const dayVote = ownDayVote(ctx);
  const myTurn = board.speakingSeat === selfSeat;
  const lastWords = lastWordsViewOf(display);
  const lastWordsMine = lastWords !== null && lastWords.current === selfSeat;
  const speechCopy = speechCopyFor(ctx.phase);
  const nightWolfEvents = currentNightWolfEvents(ctx.privateEvents);
  const wolfVotes = currentWolfVotes(ctx.privateEvents);

  const showSpectator = !(display.self.alive || ctx.pending !== null || badgeTransferMine);
  const showSpeech = (display.self.alive && myTurn) || lastWordsMine;
  const showNight =
    ctx.pending === 'chat' ||
    ctx.pending === 'kill' ||
    ctx.pending === 'check' ||
    ctx.pending === 'witch' ||
    ctx.wolfVoteOpen === true;
  const showVote =
    display.self.alive &&
    (ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF') &&
    (dayVote !== undefined || ctx.legalTargets.length > 0);
  const showSheriffSignup = ctx.phase === 'DAY_SHERIFF_SIGNUP' && display.self.alive;
  const showSheriffWithdraw = ctx.phase === 'DAY_SHERIFF_WITHDRAW';
  const showSheriffVote =
    (ctx.phase === 'DAY_SHERIFF_VOTE' || ctx.phase === 'DAY_SHERIFF_RUNOFF') &&
    election.isVoter &&
    display.self.alive &&
    !castSheriffVote;
  const showShoot = ctx.pending === 'shoot';
  const showExpose = display.self.alive && ctx.self.role === 'wolf' && canSelfExpose(ctx.phase);

  const hasContent =
    showSpectator ||
    showSpeech ||
    showNight ||
    showVote ||
    showSheriffSignup ||
    showSheriffWithdraw ||
    showSheriffVote ||
    orderMine ||
    badgeTransferMine ||
    showShoot ||
    showExpose;

  if (!hasContent && !settlement) return null;

  const waiting = (showSpeech && voiceActive) || (showVote && dayVote === undefined && turnBlocked);
  return (
    <footer
      ref={watchActionArea}
      className={waiting ? 'app__footer app__footer--waiting' : 'app__footer'}
    >
      {settlement ? (
        <p className="settlement" role="status" tabIndex={-1} ref={showSettlement}>
          时间到，正在
          {ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF' ? '计票' : '结算'}…{' '}
          {settlement.slow ? (
            <button type="button" className="button" onClick={() => void settlement.retry()}>
              刷新状态
            </button>
          ) : null}
          {settlement.note === null ? null : <span role="status">{settlement.note}</span>}
        </p>
      ) : null}
      {showSpectator ? (
        <SpectatorBar truthEnabled={truthEnabled} onToggleTruth={onToggleTruth} />
      ) : null}
      {showSheriffSignup ? (
        <SheriffSignup
          election={election}
          selfSeat={selfSeat}
          onSignup={(run) => void onSubmitAction({ type: 'SHERIFF_SIGNUP', run })}
        />
      ) : null}
      {showSheriffWithdraw ? (
        <SheriffWithdraw
          candidates={election.candidates}
          withdrawn={election.withdrawn}
          selfSeat={selfSeat}
          decided={withdrawalDecision}
          onWithdraw={(withdraw) => void onSubmitAction({ type: 'SHERIFF_WITHDRAW', withdraw })}
        />
      ) : null}
      {showSheriffVote ? (
        <SheriffVoteInput
          election={election}
          selfSeat={selfSeat}
          characters={characters}
          onVote={(target) =>
            void onSubmitAction({ type: 'SHERIFF_VOTE', target: target < 0 ? 'abstain' : target })
          }
        />
      ) : null}
      {orderMine ? (
        <SheriffOrderPicker
          options={orderOptions}
          aliveSeats={display.aliveSeats}
          characters={characters}
          onChoose={(startSeat, direction) =>
            void onSubmitAction({ type: 'SHERIFF_ORDER', startSeat, direction })
          }
        />
      ) : null}
      {badgeTransferMine ? (
        <BadgeTransferPanel
          targets={ctx.aliveSeats.filter((seat) => seat !== selfSeat)}
          characters={characters}
          onTransfer={(target) => void onSubmitAction({ type: 'BADGE_TRANSFER', target })}
        />
      ) : null}
      {showSpeech ? (
        voiceActive ? (
          <p className="input__hint" role="status">
            语音播报结束后自动显示输入区…
          </p>
        ) : (
          <SpeechInput
            remaining={remaining ?? 0}
            onSubmit={(text) => void onSubmitAction({ type: 'SPEECH', text })}
            onSkip={() => void onSubmitAction({ type: 'SPEECH_SKIP' })}
            onDraft={onDraft}
            heading={speechCopy.heading}
            hint={speechCopy.hint}
            submitLabel={speechCopy.submitLabel}
            skipLabel={speechCopy.skipLabel}
          />
        )
      ) : null}
      {showNight ? (
        <NightAction
          pending={
            ctx.pending === 'wolf-vote' || ctx.pending === 'wolf-runoff'
              ? ctx.pending
              : ctx.wolfVoteOpen === true
                ? 'wolf-vote'
                : (ctx.pending as 'chat' | 'kill' | 'check' | 'witch')
          }
          characters={characters}
          hasVoted={wolfVotes.some((vote) => vote.seat === selfSeat)}
          chatSeconds={view.timer?.totalSeconds ?? 100}
          voteSeconds={view.timer?.totalSeconds ?? 20}
          currentRemaining={remaining}
          timerStartedAt={view.timer?.startedAt ?? null}
          readyAfterSeconds={view.ai?.mode === 'scripted' ? 5 : 30}
          readySeats={nightWolfEvents
            .filter((event) => event.type === 'WOLF_READY_MARKED')
            .map((event) => (event.payload as { seat: number }).seat)}
          wolfCount={
            ctx.knowledge.teammates.filter((teammate) => ctx.aliveSeats.includes(teammate)).length +
            1
          }
          selfReady={nightWolfEvents.some(
            (event) =>
              event.type === 'WOLF_READY_MARKED' &&
              (event.payload as { seat: number }).seat === selfSeat,
          )}
          onReady={() => void onSubmitAction({ type: 'WOLF_READY' })}
          waiting={
            ctx.wolfVoteOpen === true &&
            ctx.pending !== 'wolf-vote' &&
            ctx.pending !== 'wolf-runoff'
          }
          targets={
            ctx.wolfCandidates ??
            ctx.legalTargets
              .filter(
                (target) =>
                  typeof target === 'number' &&
                  target !== selfSeat &&
                  !(ctx.pending === 'kill' && ctx.knowledge.teammates.includes(target)),
              )
              .map((target) => Number(target))
          }
          wolfVotes={wolfVotes}
          selfSeat={selfSeat}
          localTarget={wolfTarget}
          selfConfirmed={wolfVotes.some((vote) => vote.seat === selfSeat && vote.confirmed)}
          onConfirmVote={() => {
            const target = wolfTarget ?? wolfVotes.find((vote) => vote.seat === selfSeat)?.target;
            if (typeof target !== 'number') return;
            onWolfTargetChange(null);
            void onSubmitAction({ type: 'WOLF_VOTE', target, confirmed: true });
          }}
          potions={ctx.knowledge.potions}
          killTarget={ctx.knowledge.knownKillTarget}
          onChat={(text) => void onSubmitAction({ type: 'WOLF_CHAT', text })}
          onTarget={(target) => {
            if (ctx.wolfVoteOpen === true) {
              onWolfTargetChange(target);
              void onSubmitAction({ type: 'WOLF_VOTE', target, confirmed: false });
              return;
            }
            void onSubmitAction({
              type: ctx.pending === 'kill' ? 'WOLF_KILL' : 'SEER_CHECK',
              target,
            });
          }}
          onWitch={(choice) => {
            if (choice === 'none') {
              void onSubmitAction({ type: 'WITCH_ACT', potion: 'none' });
              return;
            }
            const [potion, raw] = choice.split(':');
            void onSubmitAction({
              type: 'WITCH_ACT',
              potion: potion as 'heal' | 'poison',
              target: Number(raw),
            });
          }}
        />
      ) : null}
      {showShoot ? (
        <ShootInput
          targets={ctx.legalTargets
            .filter((target) => typeof target === 'number' && target !== selfSeat)
            .map((target) => Number(target))}
          characters={characters}
          onShoot={(target) =>
            void onSubmitAction({
              type: 'HUNTER_SHOOT',
              ...(target === null ? {} : { target }),
            })
          }
        />
      ) : null}
      {showVote ? (
        dayVote !== undefined ? (
          <VoteReceipt target={dayVote.target} characters={characters} />
        ) : turnBlocked ? (
          <p className="input__hint" role="status">
            {voiceActive ? '听完或快进后，就能投票' : '关闭结果提示后，就能投票'}
          </p>
        ) : (
          <VoteInput
            key={`${ctx.day}:${ctx.phase}:${selfSeat}`}
            targets={ctx.legalTargets
              .filter(
                (target) =>
                  typeof target === 'number' &&
                  target !== selfSeat &&
                  ctx.aliveSeats.includes(target),
              )
              .map((target) => Number(target))}
            allowAbstain={ctx.phase === 'DAY_VOTE' && ctx.legalTargets.includes('abstain')}
            characters={characters}
            onVote={(target) =>
              onSubmitAction({ type: 'VOTE', target: target < 0 ? 'abstain' : target })
            }
          />
        )
      ) : null}
      {showExpose ? <SelfExposeButton onExpose={() => void onExpose()} /> : null}
    </footer>
  );
}

// 转屏或上方出现提示时，浏览器不会为仍有焦点的操作重新滚动。
// 只移动本操作区，避免带动记录或外层页面。长文本框的光标仍由浏览器处理。
function watchActionArea(area: HTMLElement | null) {
  if (!area || typeof ResizeObserver === 'undefined') return;
  const reveal = () => {
    const target = document.activeElement;
    if (
      !(target instanceof HTMLElement) ||
      !area.contains(target) ||
      !target.matches('button, textarea, input, .voice-input__preview')
    )
      return;
    const rect = target.getBoundingClientRect();
    const room = area.clientHeight - rect.height;
    if (room < 0) return;
    const margin = Math.min(5, room / 2);
    const offset = rect.top - area.getBoundingClientRect().top - area.clientTop;
    if (offset < margin) area.scrollTop += offset - margin;
    else if (offset > room - margin) area.scrollTop += offset - room + margin;
  };
  const resize = new ResizeObserver(reveal);
  resize.observe(area);
  // 原生 Tab 滚动有时只显示文本框或折行确认的一部分。等浏览器完成定位再校正。
  let frame = 0;
  const onFocus = () => {
    cancelAnimationFrame(frame);
    if (document.documentElement.hasAttribute('data-board-keyboard'))
      frame = requestAnimationFrame(reveal);
  };
  area.addEventListener('focusin', onFocus);
  return () => {
    resize.disconnect();
    cancelAnimationFrame(frame);
    area.removeEventListener('focusin', onFocus);
  };
}

// 归零时只从本轮的操作移到结算说明。弹窗、记录、身份和菜单不交出焦点。
// 回应、刷新按钮随后出现时不再移焦，也不触发默认操作。
function showSettlement(message: HTMLParagraphElement | null) {
  const area = message?.parentElement;
  if (!message || !area) return;
  if (area.contains(document.activeElement)) message.focus({ preventScroll: true });
  area.scrollTop = 0;
}
