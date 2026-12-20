import type { ProjectedContext } from '@shared/project';
import type { TruthView } from '@shared/truth';

import type { ApiClient, GameViewResponse } from '../api';
import {
  canSelfExpose,
  currentNightWolfEvents,
  currentWolfVotes,
  phaseHintOf,
  speechCopyFor,
} from '../app-helpers';
import {
  buildBoard,
  hasCastSheriffVote,
  lastWordsViewOf,
  ownDayVote,
  ownWithdrawalDecision,
  sheriffElectionOf,
  sheriffOrderOptions,
  shouldHideDeaths,
} from '../game-state';
import { announcementsFrom, type Announcement } from '../voice';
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
import { TruthViewPanel } from './TruthViewPanel';
import { VoiceStage } from './VoiceStage';
import { VoteInput, VoteReceipt } from './VoteInput';

export interface GameFooterProps {
  gameId: string;
  api: ApiClient;
  view: GameViewResponse;
  display: ProjectedContext;
  board: ReturnType<typeof buildBoard>;
  sheriffSeat: number | null;
  remaining: number | null;
  voiceOn: boolean;
  autoAdvance: boolean;
  voiceActive: boolean;
  onVoiceActiveChange: (active: boolean) => void;
  onVoiceCurrentChange: (current: Announcement | null) => void;
  truthEnabled: boolean;
  truthData: TruthView | null;
  onToggleTruth: () => void;
  wolfTarget: number | null;
  onWolfTargetChange: (target: number | null) => void;
  onDraft: (text: string) => void;
  onSubmitAction: (action: Record<string, unknown>) => Promise<void>;
  onExpose: () => Promise<void>;
}

/**
 * 对局底部操作区装配（RFC-032 按 STYLE-6 从 App.tsx 拆出）。
 */
export function GameFooter({
  gameId,
  api,
  view,
  display,
  board,
  sheriffSeat,
  remaining,
  voiceOn,
  autoAdvance,
  voiceActive,
  onVoiceActiveChange,
  onVoiceCurrentChange,
  truthEnabled,
  truthData,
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

  return (
    <footer className="app__footer">
      {voiceOn ? (
        <VoiceStage
          gameId={gameId}
          api={api}
          announcements={announcementsFrom(display, display.self.seat)}
          phaseHint={phaseHintOf(display, board)}
          autoAdvance={autoAdvance}
          ttsEnabled={view.voiceTts === true}
          onActiveChange={onVoiceActiveChange}
          onCurrentChange={onVoiceCurrentChange}
        />
      ) : null}
      {display.self.alive || ctx.pending !== null || badgeTransferMine ? null : (
        <SpectatorBar truthEnabled={truthEnabled} onToggleTruth={onToggleTruth} />
      )}
      {shouldHideDeaths(ctx) || !truthEnabled || truthData === null ? null : (
        <TruthViewPanel truthData={truthData} />
      )}
      {ctx.phase === 'DAY_SHERIFF_SIGNUP' && display.self.alive ? (
        <SheriffSignup
          election={election}
          selfSeat={selfSeat}
          onSignup={(run) => void onSubmitAction({ type: 'SHERIFF_SIGNUP', run })}
        />
      ) : null}
      {ctx.phase === 'DAY_SHERIFF_WITHDRAW' ? (
        <SheriffWithdraw
          candidates={election.candidates}
          withdrawn={election.withdrawn}
          selfSeat={selfSeat}
          decided={withdrawalDecision}
          onWithdraw={(withdraw) => void onSubmitAction({ type: 'SHERIFF_WITHDRAW', withdraw })}
        />
      ) : null}
      {(ctx.phase === 'DAY_SHERIFF_VOTE' || ctx.phase === 'DAY_SHERIFF_RUNOFF') &&
      election.isVoter &&
      display.self.alive &&
      !castSheriffVote ? (
        <SheriffVoteInput
          election={election}
          selfSeat={selfSeat}
          onVote={(target) =>
            void onSubmitAction({ type: 'SHERIFF_VOTE', target: target < 0 ? 'abstain' : target })
          }
        />
      ) : null}
      {orderMine ? (
        <SheriffOrderPicker
          options={orderOptions}
          onChoose={(startSeat, direction) =>
            void onSubmitAction({ type: 'SHERIFF_ORDER', startSeat, direction })
          }
        />
      ) : null}
      {badgeTransferMine ? (
        <BadgeTransferPanel
          targets={ctx.aliveSeats.filter((seat) => seat !== selfSeat)}
          onTransfer={(target) => void onSubmitAction({ type: 'BADGE_TRANSFER', target })}
        />
      ) : null}
      {(display.self.alive && myTurn) || lastWordsMine ? (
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
      {ctx.pending === 'chat' ||
      ctx.pending === 'kill' ||
      ctx.pending === 'check' ||
      ctx.pending === 'witch' ||
      ctx.wolfVoteOpen === true ? (
        <NightAction
          pending={
            ctx.pending === 'wolf-vote' || ctx.pending === 'wolf-runoff'
              ? ctx.pending
              : ctx.wolfVoteOpen === true
                ? 'wolf-vote'
                : (ctx.pending as 'chat' | 'kill' | 'check' | 'witch')
          }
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
      {ctx.pending === 'shoot' ? (
        <ShootInput
          targets={ctx.legalTargets
            .filter((target) => typeof target === 'number' && target !== selfSeat)
            .map((target) => Number(target))}
          onShoot={(target) =>
            void onSubmitAction({
              type: 'HUNTER_SHOOT',
              ...(target === null ? {} : { target }),
            })
          }
        />
      ) : null}
      {display.self.alive && (ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF') ? (
        dayVote === undefined ? (
          <VoteInput
            targets={ctx.legalTargets
              .filter(
                (target) =>
                  typeof target === 'number' &&
                  target !== selfSeat &&
                  ctx.aliveSeats.includes(target),
              )
              .map((target) => Number(target))}
            allowAbstain={ctx.phase === 'DAY_VOTE'}
            onVote={(target) =>
              void onSubmitAction({ type: 'VOTE', target: target < 0 ? 'abstain' : target })
            }
          />
        ) : (
          <VoteReceipt target={dayVote.target} />
        )
      ) : null}
      {display.self.alive && ctx.self.role === 'wolf' && canSelfExpose(ctx.phase) ? (
        <SelfExposeButton onExpose={() => void onExpose()} />
      ) : null}
    </footer>
  );
}
