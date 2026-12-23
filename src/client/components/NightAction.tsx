import { useEffect, useState } from 'react';

import { SPEECH_MAX_CHARS, charCount } from '@shared/speech';
import { ROLE_LABELS, TERMS } from '@shared/terms';

import type { SpeechInputEngine } from '../audio/speech-input';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { useVoiceInput } from '../use-voice-input';
import type { WolfTurn } from '../wolf-turn';
import { CharacterAvatar } from './CharacterAvatar';
import { TargetPicker } from './TargetPicker';
import { VoiceInputButton, VoiceInputFeedback } from './VoiceInputButton';

/**
 * 夜间行动（RFC-012 / RFC-018 / RFC-019 / RFC-032 / RFC-033 AC-9）。
 *
 * - 查验、毒药与刀人统一升级为带头像「点选 → 确认」两步防误触面板；
 * - 狼队自由投票展示角色头像并保留 RUL-15 的未确认意向 + 确认锁定契约。
 */
export function NightAction({
  pending,
  targets,
  potions,
  killTarget,
  wolfVotes,
  characters,
  selfConfirmed = false,
  selfSeat = 0,
  localTarget = null,
  onConfirmVote,
  wolfStage = 'ready',
  onRecheck,
  chatSeconds = 100,
  voteSeconds = 20,
  currentRemaining = null,
  timerStartedAt = null,
  readyAfterSeconds = 30,
  readySeats = [],
  wolfCount = 0,
  selfReady = false,
  onReady,
  onChat,
  onTarget,
  onWitch,
  voiceEngine,
}: {
  pending: 'chat' | 'kill' | 'wolf-vote' | 'wolf-runoff' | 'check' | 'witch';
  targets: number[];
  potions: { heal: 'available' | 'used'; poison: 'available' | 'used' };
  /** 用药者看到的刀口（没有则为 null）。 */
  killTarget: number | null;
  /** 狼队当前票型（只有狼看得到）。 */
  wolfVotes: { seat: number; target: number | 'abstain'; confirmed: boolean }[];
  characters?: CharacterAssignment;
  waiting?: boolean;
  hasVoted?: boolean;
  selfConfirmed?: boolean;
  selfSeat?: number;
  localTarget?: number | null;
  onConfirmVote?: (target: number) => void;
  wolfStage?: WolfTurn['stage'];
  onRecheck?: () => void;
  chatSeconds?: number;
  voteSeconds?: number;
  currentRemaining?: number | null;
  timerStartedAt?: number | null;
  readyAfterSeconds?: number;
  readySeats?: number[];
  wolfCount?: number;
  selfReady?: boolean;
  onReady?: () => void;
  onChat: (text: string) => void;
  onTarget: (target: number) => void;
  onWitch: (choice: 'none' | `heal:${number}` | `poison:${number}`) => void;
  voiceEngine?: SpeechInputEngine;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [chatDraft, setChatDraft] = useState('');
  const [pickedTarget, setPickedTarget] = useState<number | null>(null);
  const chatVoice = useVoiceInput({
    ...(voiceEngine === undefined ? {} : { engine: voiceEngine }),
    onAppend(segment) {
      setChatDraft((previous) => `${previous}${segment}`);
    },
  });
  const abortChatVoice = chatVoice.abort;
  const remaining =
    currentRemaining ?? Math.max(0, (pending === 'chat' ? chatSeconds : voteSeconds) - elapsed);
  const expired = remaining <= 0;
  const locked = expired || wolfStage !== 'ready';
  const progress =
    expired || wolfStage === 'ready' ? null : (
      <p role="status" className="night__hint">
        {wolfStage === 'sending' ? '正在提交…' : '正在核对狼队进度…'}
        {wolfStage === 'checking' ? (
          <button type="button" className="button" onClick={onRecheck}>
            重新核对
          </button>
        ) : null}
      </p>
    );

  useEffect(() => {
    setElapsed(0);
    setPickedTarget(null);
    if (pending !== 'chat') abortChatVoice();
    const timer = setInterval(() => setElapsed((value) => value + 1), 1_000);
    return () => clearInterval(timer);
  }, [pending, abortChatVoice]);

  useEffect(() => {
    if (pickedTarget !== null && !targets.includes(pickedTarget)) setPickedTarget(null);
  }, [pickedTarget, targets]);

  useEffect(() => {
    if (pending === 'chat' && expired) abortChatVoice();
  }, [pending, expired, abortChatVoice]);

  if (pending === 'chat') {
    const readyElapsed =
      currentRemaining !== null
        ? Math.max(0, chatSeconds - currentRemaining)
        : timerStartedAt !== null
          ? Math.max(0, Math.floor((Date.now() - timerStartedAt) / 1000))
          : elapsed;
    const canReady = readyElapsed >= readyAfterSeconds;

    return (
      <section className="night" aria-label={`${ROLE_LABELS.wolf}队讨论`}>
        <p className="night__hint">狼队讨论：还剩 {remaining} 秒，超时自动进入投票。</p>
        {progress}
        <p className="night__hint">
          已准备 {readySeats.length}/{wolfCount} 人{selfReady ? '（你已准备）' : ''}
        </p>
        {onReady === undefined ? null : (
          <button
            type="button"
            className="button"
            disabled={locked || !canReady || selfReady}
            onClick={onReady}
          >
            {selfReady
              ? '已准备，等待队友'
              : canReady
                ? '准备完成'
                : `准备完成（${Math.max(0, readyAfterSeconds - readyElapsed)} 秒后可点）`}
          </button>
        )}
        <form
          className="night__chat"
          onSubmit={(event) => {
            event.preventDefault();
            if (locked || charCount(chatDraft) > SPEECH_MAX_CHARS) return;
            chatVoice.abort();
            if (chatDraft.trim() !== '') onChat(chatDraft);
            setChatDraft('');
          }}
        >
          <label className="sr-only" htmlFor="wolf-chat">
            狼队讨论
          </label>
          <input
            id="wolf-chat"
            name="wolf-chat"
            className="night__input"
            placeholder="和队友商量今晚的计划…"
            autoComplete="off"
            readOnly={expired}
            maxLength={SPEECH_MAX_CHARS + 50}
            value={chatDraft}
            onChange={(event) => setChatDraft(event.target.value)}
          />
          <span className="input__meta" aria-live="off">
            {charCount(chatDraft)}/{SPEECH_MAX_CHARS} 字
          </span>
          <VoiceInputButton
            supported={chatVoice.supported}
            listening={chatVoice.listening}
            disabled={expired}
            compact
            onToggle={chatVoice.toggle}
          />
          <button
            type="submit"
            className="button button--primary"
            disabled={locked || charCount(chatDraft) > SPEECH_MAX_CHARS}
          >
            说
          </button>
        </form>
        <VoiceInputFeedback interimText={chatVoice.interimText} error={chatVoice.error} />
        {charCount(chatDraft) > SPEECH_MAX_CHARS ? (
          <p className="input__error" role="alert">
            超过 {SPEECH_MAX_CHARS} 字，请删减后再发。
          </p>
        ) : null}
      </section>
    );
  }

  if (pending === 'witch') {
    const canHeal = potions.heal === 'available' && killTarget !== null && killTarget !== selfSeat;
    const canPoison = potions.poison === 'available' && targets.length > 0;
    const secondary = [
      ...(canHeal
        ? [{ label: `用解药救 ${killTarget} 号`, onClick: () => onWitch(`heal:${killTarget}`) }]
        : []),
      { label: '不用药', onClick: () => onWitch('none') },
    ];

    return (
      <section className="night night--witch" aria-label={`${ROLE_LABELS.witch}用药`}>
        <p className="night__supplies">
          解药 {potions.heal === 'available' ? 1 : 0} 瓶 · 毒药{' '}
          {potions.poison === 'available' ? 1 : 0} 瓶
        </p>
        <p className="night__hint">
          今晚的刀口是 {killTarget === null ? '没人' : `${killTarget} 号`}。
        </p>
        {potions.heal === 'available' && killTarget === selfSeat ? (
          <p className="night__hint" role="note">
            {ROLE_LABELS.witch}不能自救。你可以毒一名玩家，或不用药。
          </p>
        ) : null}
        {canPoison ? (
          <TargetPicker
            targets={targets}
            {...(characters === undefined ? {} : { characters })}
            selected={pickedTarget}
            onSelect={setPickedTarget}
            candidatePrefix="用毒药毒"
            confirmDanger
            confirmDisabled={pickedTarget === null}
            confirmLabel={pickedTarget === null ? '先选要毒的目标' : `确认毒杀 ${pickedTarget} 号`}
            onConfirm={() => {
              if (pickedTarget === null) return;
              const target = pickedTarget;
              setPickedTarget(null);
              onWitch(`poison:${target}`);
            }}
            secondaryActions={secondary}
          />
        ) : (
          <div className="night__buttons">
            {secondary.map((action) => (
              <button key={action.label} type="button" className="button" onClick={action.onClick}>
                {action.label}
              </button>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (pending === 'wolf-vote' || pending === 'wolf-runoff') {
    const isRunoff = pending === 'wolf-runoff';
    const serverVote = wolfVotes.find((vote) => vote.seat === selfSeat);
    const selection = serverVote?.target ?? localTarget;
    const ownTarget =
      selfConfirmed || (typeof selection === 'number' && targets.includes(selection))
        ? selection
        : null;

    return (
      <section className="night" data-ballot-actions aria-label={`${ROLE_LABELS.wolf}队投票`}>
        <p className="night__hint">
          {isRunoff
            ? '平票了，只能投并列者（且不能弃权）。'
            : '狼队投票决定今晚行动目标；票型只有狼看得到。'}
          {selfConfirmed ? '' : ` 还剩 ${remaining} 秒。`}
        </p>
        {progress}

        {wolfVotes.length === 0 ? null : (
          <p className="night__hint" aria-live="polite">
            已确认 {wolfVotes.filter((vote) => vote.confirmed).length}/{wolfCount} 票
          </p>
        )}
        {wolfVotes.length === 0 ? null : (
          <ul className="night__chat-log" aria-label="当前票型">
            {wolfVotes.map((vote, index) => (
              <li key={`${vote.seat}-${index}`}>
                {vote.seat} 号
                {vote.confirmed
                  ? vote.target === 'abstain'
                    ? '已确认弃权'
                    : `已确认投 ${vote.target} 号`
                  : vote.target === 'abstain'
                    ? '想弃权（未确认）'
                    : `想投 ${vote.target} 号（未确认）`}
              </li>
            ))}
          </ul>
        )}
        {selfConfirmed ? (
          <p className="night__hint">
            你已确认
            {ownTarget === 'abstain' ? '弃权' : `投 ${ownTarget ?? '?'} 号`}
            ，不能再改。
          </p>
        ) : (
          <>
            <p className="night__hint" id="wolf-selection">
              {ownTarget === null
                ? '先选一个目标；确认前可以改。'
                : `当前选择：${ownTarget} 号（未确认）`}
            </p>
            <div className="night__buttons">
              {targets.map((seat) => {
                const character = characterForSeat(characters, seat);
                return (
                  <button
                    key={seat}
                    type="button"
                    className={`button target-card${ownTarget === seat ? ' button--selected target-card--selected' : ''}`}
                    aria-pressed={ownTarget === seat}
                    aria-label={`选 ${seat} 号`}
                    data-char={character.id}
                    disabled={locked}
                    onClick={() => onTarget(seat)}
                  >
                    <CharacterAvatar seat={seat} character={character} size="xs" />
                    <span className="target-card__info">
                      <strong className="target-card__seat">选 {seat} 号</strong>
                      <span className="target-card__nick">{character.name}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              key={ownTarget}
              type="button"
              className="button button--primary"
              aria-describedby="wolf-selection"
              disabled={locked || !serverVote || typeof ownTarget !== 'number'}
              onClick={() => {
                if (typeof ownTarget === 'number') onConfirmVote?.(ownTarget);
              }}
            >
              确认
            </button>
          </>
        )}
      </section>
    );
  }

  const verb = pending === 'kill' ? TERMS.knife.label : TERMS.check.label;
  return (
    <section
      className={pending === 'check' ? 'night night--check' : 'night'}
      aria-label={pending === 'kill' ? `${ROLE_LABELS.wolf}刀人` : `${ROLE_LABELS.seer}查验`}
    >
      {pending === 'kill' ? (
        <p className="night__hint">
          狼队今晚只有一刀：<strong>你选谁，今晚就刀谁</strong>。
        </p>
      ) : (
        <>
          <h2>今晚查验谁？</h2>
          <p className="night__hint">每晚一次，结果仅你可见</p>
        </>
      )}
      <TargetPicker
        targets={targets}
        {...(characters === undefined ? {} : { characters })}
        selected={pickedTarget}
        onSelect={setPickedTarget}
        candidatePrefix={verb}
        confirmDisabled={pickedTarget === null}
        confirmLabel={
          pickedTarget === null
            ? `请先选择要${verb}的目标`
            : pending === 'kill'
              ? `确认${verb} ${pickedTarget} 号`
              : `确认查验 ${pickedTarget} 号`
        }
        onConfirm={() => {
          if (pickedTarget === null) return;
          const target = pickedTarget;
          setPickedTarget(null);
          onTarget(target);
        }}
      />
    </section>
  );
}
