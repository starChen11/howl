import { useEffect, useRef } from 'react';

import { charCount } from '@shared/speech';

import type { SpeechInputEngine } from '../audio/speech-input';
import { expressionForPublicState } from '../characters/expression';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { useVoiceInput } from '../use-voice-input';
import { CharacterAvatar, CharacterPortrait } from './CharacterAvatar';
import { VoiceInputButton, VoiceInputFeedback } from './VoiceInputButton';

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const POSTMORTEM_MAX_CHARS = 500;

export function PostmortemTurn({
  turnSeat,
  playerSeat,
  label,
  characters,
  busy,
  pendingQuestion,
  humanAnswer,
  onHumanAnswerChange,
  onAnswerHuman,
  target,
  onSelectTarget,
  question,
  onQuestionChange,
  onAsk,
  onFinish,
  voiceEngine,
}: {
  turnSeat: number;
  playerSeat: number;
  label: (seat: number) => string;
  characters?: CharacterAssignment;
  busy: boolean;
  pendingQuestion: { seat: number; target: number; question: string } | null;
  humanAnswer: string;
  onHumanAnswerChange: (value: string) => void;
  onAnswerHuman: () => void;
  target: number | null;
  onSelectTarget: (seat: number) => void;
  question: string;
  onQuestionChange: (value: string) => void;
  onAsk: () => void;
  onFinish: () => void;
  voiceEngine?: SpeechInputEngine;
}) {
  const humanAnswerRef = useRef(humanAnswer);
  humanAnswerRef.current = humanAnswer;
  const questionRef = useRef(question);
  questionRef.current = question;

  const voice = useVoiceInput({
    ...(voiceEngine === undefined ? {} : { engine: voiceEngine }),
    onAppend(segment) {
      if (pendingQuestion !== null) {
        const next = `${humanAnswerRef.current}${segment}`;
        humanAnswerRef.current = next;
        onHumanAnswerChange(next);
      } else {
        const next = `${questionRef.current}${segment}`;
        questionRef.current = next;
        onQuestionChange(next);
      }
    },
  });
  const abortVoice = voice.abort;
  const questionKey =
    pendingQuestion === null
      ? `ask:${turnSeat}`
      : `ans:${pendingQuestion.seat}:${pendingQuestion.question}`;

  useEffect(() => {
    abortVoice();
  }, [questionKey, abortVoice]);

  const answerOver = charCount(humanAnswer) > POSTMORTEM_MAX_CHARS;
  const questionOver = charCount(question) > POSTMORTEM_MAX_CHARS;
  const banterExpression = expressionForPublicState({ phase: 'FINISHED', isPostmortem: true });
  const askerProfile =
    characters === undefined || pendingQuestion === null
      ? undefined
      : characterForSeat(characters, pendingQuestion.seat);
  const turnProfile = characters === undefined ? undefined : characterForSeat(characters, turnSeat);

  return (
    <div className="postmortem__turn">
      {pendingQuestion === null ? (
        <div className="postmortem__speaker-head">
          {turnProfile === undefined ? null : (
            <CharacterAvatar seat={turnSeat} character={turnProfile} size="sm" />
          )}
          <h3>轮到 {label(turnSeat)}</h3>
        </div>
      ) : null}
      {pendingQuestion !== null ? (
        <>
          <h3>{label(pendingQuestion.seat)} 问你</h3>
          <div className="postmortem__banter">
            {askerProfile === undefined ? null : (
              <div className="postmortem__banter-portrait">
                <CharacterPortrait
                  seat={pendingQuestion.seat}
                  character={askerProfile}
                  expression={banterExpression}
                />
              </div>
            )}
            <p className="postmortem__directed">
              <strong>{label(pendingQuestion.seat)}：</strong>
              {pendingQuestion.question}
            </p>
          </div>
          <label className="postmortem__question">
            你的回答
            <textarea
              className="postmortem__box"
              value={humanAnswer}
              onChange={(event) => onHumanAnswerChange(event.target.value)}
              rows={3}
              maxLength={500}
            />
          </label>
          <div className="postmortem__actions">
            <button
              className="button button--primary"
              type="button"
              disabled={busy || answerOver || humanAnswer.trim() === ''}
              onClick={() => {
                voice.abort();
                onAnswerHuman();
              }}
            >
              回答
            </button>
            <VoiceInputButton
              supported={voice.supported}
              listening={voice.listening}
              disabled={busy}
              compact
              onToggle={voice.toggle}
            />
          </div>
          <VoiceInputFeedback interimText={voice.interimText} error={voice.error} />
          {answerOver ? (
            <p className="input__error" role="alert">
              超过 {POSTMORTEM_MAX_CHARS} 字，请删减后再回答。
            </p>
          ) : null}
        </>
      ) : turnSeat === playerSeat ? (
        <>
          <div className="postmortem__targets">
            {SEATS.filter((seat) => seat !== playerSeat).map((seat) => {
              const profile =
                characters === undefined ? undefined : characterForSeat(characters, seat);
              return (
                <button
                  key={seat}
                  type="button"
                  className={`button${target === seat ? ' button--selected' : ''}`}
                  onClick={() => onSelectTarget(seat)}
                >
                  {profile === undefined ? null : (
                    <CharacterAvatar seat={seat} character={profile} size="xs" />
                  )}
                  <span>{label(seat)}</span>
                </button>
              );
            })}
          </div>
          <label className="postmortem__question">
            拷问内容
            <textarea
              className="postmortem__box"
              value={question}
              onChange={(event) => onQuestionChange(event.target.value)}
              rows={2}
              maxLength={500}
            />
          </label>
          <div className="postmortem__actions">
            <button
              className="button button--primary"
              type="button"
              disabled={busy || target === null || questionOver || question.trim() === ''}
              onClick={() => {
                voice.abort();
                onAsk();
              }}
            >
              提问
            </button>
            <VoiceInputButton
              supported={voice.supported}
              listening={voice.listening}
              disabled={busy}
              compact
              onToggle={voice.toggle}
            />
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => {
                voice.abort();
                onFinish();
              }}
            >
              结束我的拷问
            </button>
          </div>
          <VoiceInputFeedback interimText={voice.interimText} error={voice.error} />
          {questionOver ? (
            <p className="input__error" role="alert">
              超过 {POSTMORTEM_MAX_CHARS} 字，请删减后再提问。
            </p>
          ) : null}
        </>
      ) : (
        <p className="postmortem__status">{busy ? '正在思考要拷问谁…' : '等待对方发言…'}</p>
      )}
    </div>
  );
}
