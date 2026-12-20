import { expressionForPublicState } from '../characters/expression';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar, CharacterPortrait } from './CharacterAvatar';

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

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
}) {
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
              disabled={busy || humanAnswer.trim() === ''}
              onClick={onAnswerHuman}
            >
              回答
            </button>
          </div>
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
              disabled={busy || target === null || question.trim() === ''}
              onClick={onAsk}
            >
              提问
            </button>
            <button className="button" type="button" disabled={busy} onClick={onFinish}>
              结束我的拷问
            </button>
          </div>
        </>
      ) : (
        <p className="postmortem__status">{busy ? '正在思考要拷问谁…' : '等待对方发言…'}</p>
      )}
    </div>
  );
}
