import { useEffect, useLayoutEffect, useRef } from 'react';

import { charCount } from '@shared/speech';

import type { SpeechInputEngine } from '../audio/speech-input';
import { expressionForPublicState } from '../characters/expression';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { VoteBarItem } from '../replay-helpers';
import { useVoiceInput } from '../use-voice-input';
import { CharacterAvatar, CharacterPortrait } from './CharacterAvatar';
import type { PostmortemEntry } from './PostmortemPanel';
import { VoiceInputButton, VoiceInputFeedback } from './VoiceInputButton';
import { VoteBarSummary } from './VoteBarSummary';

const POSTMORTEM_SPEECH_MAX_CHARS = 500;

export function PostmortemVoting({
  seats,
  label,
  characters,
  busy,
  onVote,
}: {
  seats: readonly number[];
  label: (seat: number) => string;
  characters?: CharacterAssignment;
  busy: boolean;
  onVote: (seat: number) => void;
}) {
  return (
    <div className="postmortem__vote">
      <h3>投票：本局最大责任人</h3>
      <p>每个人一票，可以投自己。最高票者负责发表感想；并列则并列者共同承担。</p>
      {busy ? <p className="postmortem__status">正在收集投票…</p> : null}
      <div className="postmortem__targets">
        {seats.map((seat) => {
          const profile = characters === undefined ? undefined : characterForSeat(characters, seat);
          return (
            <button
              key={seat}
              type="button"
              className="button"
              disabled={busy}
              onClick={() => onVote(seat)}
            >
              {profile === undefined ? null : (
                <CharacterAvatar seat={seat} character={profile} size="xs" />
              )}
              <span>投 {label(seat)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 按得票数降序聚合责任票条（RFC-034 §2.2 / AC-6）。 */
export function aggregatePostmortemVotes(votes: Record<number, number>): VoteBarItem[] {
  const counts = new Map<number, number>();
  for (const target of Object.values(votes)) {
    if (typeof target === 'number' && Number.isFinite(target)) {
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([target, count]) => ({
      target,
      weightText: String(count),
      weightValue: count,
      rawVotes: count,
    }))
    .sort((a, b) => b.weightValue - a.weightValue || a.target - b.target);
}

export function PostmortemResult({
  winners,
  votes,
  speeches,
  playerSeat,
  label,
  characters,
  speechDraft,
  onSpeechDraftChange,
  onSubmitSpeech,
  onEnd,
  voiceEngine,
}: {
  winners: number[];
  votes: Record<number, number>;
  speeches: Record<number, string>;
  playerSeat: number;
  label: (seat: number) => string;
  characters?: CharacterAssignment;
  speechDraft: string;
  onSpeechDraftChange: (value: string) => void;
  onSubmitSpeech: () => void;
  onEnd: () => void;
  voiceEngine?: SpeechInputEngine;
}) {
  const tallyBars = aggregatePostmortemVotes(votes);
  const speechDraftRef = useRef(speechDraft);
  speechDraftRef.current = speechDraft;
  const voice = useVoiceInput({
    ...(voiceEngine === undefined ? {} : { engine: voiceEngine }),
    onAppend(segment) {
      const next = `${speechDraftRef.current}${segment}`;
      speechDraftRef.current = next;
      onSpeechDraftChange(next);
    },
  });
  const abortVoice = voice.abort;
  const playerSpeechDone = speeches[playerSeat] !== undefined;
  useEffect(() => {
    if (playerSpeechDone) abortVoice();
  }, [playerSpeechDone, abortVoice]);
  const speechOver = charCount(speechDraft) > POSTMORTEM_SPEECH_MAX_CHARS;

  return (
    <div className="postmortem__result">
      <h3>最大责任人：{winners.map(label).join('、')}</h3>
      {tallyBars.length === 0 ? null : (
        <VoteBarSummary
          items={tallyBars}
          {...(characters === undefined ? {} : { characters })}
          ariaLabel="责任投票结果汇总"
        />
      )}
      <p>
        得票：
        {Object.entries(votes)
          .map(([seat, vote]) => `${seat}→${vote}`)
          .join('，')}
      </p>
      {winners.map((seat) => {
        const profile = characters === undefined ? undefined : characterForSeat(characters, seat);
        return (
          <article key={seat} className="postmortem__speech">
            <div className="postmortem__speaker-head">
              {profile === undefined ? null : (
                <CharacterAvatar seat={seat} character={profile} size="sm" />
              )}
              <h4>{label(seat)} 的感想</h4>
            </div>
            {seat === playerSeat ? (
              speeches[seat] === undefined ? (
                <div>
                  <label className="postmortem__question">
                    最大责任人感想
                    <textarea
                      className="postmortem__box"
                      value={speechDraft}
                      onChange={(event) => onSpeechDraftChange(event.target.value)}
                      rows={3}
                      maxLength={500}
                    />
                  </label>
                  <div className="postmortem__actions">
                    <button
                      className="button button--primary"
                      type="button"
                      disabled={speechOver}
                      onClick={() => {
                        voice.abort();
                        onSubmitSpeech();
                      }}
                    >
                      发表感想
                    </button>
                    <VoiceInputButton
                      supported={voice.supported}
                      listening={voice.listening}
                      compact
                      onToggle={voice.toggle}
                    />
                  </div>
                  <VoiceInputFeedback interimText={voice.interimText} error={voice.error} />
                  {speechOver ? (
                    <p className="input__error" role="alert">
                      超过 {POSTMORTEM_SPEECH_MAX_CHARS} 字，请删减后再发表。
                    </p>
                  ) : null}
                </div>
              ) : (
                <p>{speeches[seat]}</p>
              )
            ) : (
              <p>{speeches[seat] ?? '正在酝酿感想…'}</p>
            )}
          </article>
        );
      })}
      <button
        className="button"
        type="button"
        onClick={() => {
          voice.abort();
          onEnd();
        }}
      >
        结束赛后环节
      </button>
    </div>
  );
}

export function PostmortemCard({
  entry,
  speaker,
  characters,
  playerSeat,
}: {
  entry: PostmortemEntry;
  speaker: number;
  characters: CharacterAssignment;
  playerSeat: number;
}) {
  const card = useRef<HTMLDivElement>(null);
  const profile = characterForSeat(characters, speaker);
  const answering = speaker === entry.target;
  useLayoutEffect(() => {
    // 窄屏发问时可能已滚到输入框。仅自己的提问带回回答，不打断翻看复盘。
    if (entry.seat === playerSeat) card.current?.scrollIntoView?.({ block: 'nearest' });
  }, [entry, playerSeat]);
  return (
    <div
      ref={card}
      className="postmortem__card"
      data-char={profile.id}
      role="status"
      aria-label="赛后发言"
    >
      <CharacterPortrait
        seat={speaker}
        character={profile}
        expression={expressionForPublicState({ phase: 'FINISHED', isPostmortem: true })}
      />
      <div>
        <div className="postmortem__speaker-head">
          <strong>
            {speaker} 号 · {profile.name}
          </strong>
          <span>{answering ? `回答 ${entry.seat} 号` : `向 ${entry.target} 号提问`}</span>
        </div>
        {answering ? <blockquote>{entry.question}</blockquote> : null}
        <p>{answering ? entry.answer : entry.question}</p>
      </div>
    </div>
  );
}

export function PostmortemHistory({
  history,
  label,
  characters,
}: {
  history: PostmortemEntry[];
  label: (seat: number) => string;
  characters?: CharacterAssignment;
}) {
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const node = list.current;
    if (node && following.current) node.scrollTop = node.scrollHeight;
  }, [history.length]);
  if (history.length === 0) return null;
  return (
    <ol
      className="postmortem__history"
      aria-label="赛后拷问记录"
      ref={list}
      onScroll={({ currentTarget }) => {
        following.current =
          currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 2;
      }}
    >
      {history.map((entry, index) => {
        const askerProfile =
          characters === undefined ? undefined : characterForSeat(characters, entry.seat);
        const targetProfile =
          characters === undefined ? undefined : characterForSeat(characters, entry.target);
        return (
          <li key={`${entry.seat}-${entry.target}-${index}`}>
            <div className="postmortem__dialog-line">
              {askerProfile === undefined ? null : (
                <CharacterAvatar seat={entry.seat} character={askerProfile} size="xs" />
              )}
              <strong>
                {label(entry.seat)} 问 {label(entry.target)}：
              </strong>
              <span>{entry.question}</span>
            </div>
            <p className="postmortem__dialog-reply">
              {targetProfile === undefined ? null : (
                <CharacterAvatar seat={entry.target} character={targetProfile} size="xs" />
              )}
              <span className="postmortem__answer-tag">答</span>
              {entry.answer}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
