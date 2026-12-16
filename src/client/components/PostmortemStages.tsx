import type { PostmortemEntry } from './PostmortemPanel';

export function PostmortemVoting({
  seats,
  label,
  busy,
  onVote,
}: {
  seats: readonly number[];
  label: (seat: number) => string;
  busy: boolean;
  onVote: (seat: number) => void;
}) {
  return (
    <div className="postmortem__vote">
      <h3>投票：本局最大责任人</h3>
      <p>每个人一票，可以投自己。最高票者负责发表感想；并列则并列者共同承担。</p>
      {busy ? <p className="postmortem__status">正在收集投票…</p> : null}
      <div className="postmortem__targets">
        {seats.map((seat) => (
          <button
            key={seat}
            type="button"
            className="button"
            disabled={busy}
            onClick={() => onVote(seat)}
          >
            投 {label(seat)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PostmortemResult({
  winners,
  votes,
  speeches,
  playerSeat,
  label,
  speechDraft,
  onSpeechDraftChange,
  onSubmitSpeech,
  onEnd,
}: {
  winners: number[];
  votes: Record<number, number>;
  speeches: Record<number, string>;
  playerSeat: number;
  label: (seat: number) => string;
  speechDraft: string;
  onSpeechDraftChange: (value: string) => void;
  onSubmitSpeech: () => void;
  onEnd: () => void;
}) {
  return (
    <div className="postmortem__result">
      <h3>最大责任人：{winners.map(label).join('、')}</h3>
      <p>
        得票：
        {Object.entries(votes)
          .map(([seat, vote]) => `${seat}→${vote}`)
          .join('，')}
      </p>
      {winners.map((seat) => (
        <article key={seat} className="postmortem__speech">
          <h4>{label(seat)} 的感想</h4>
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
                <button className="button button--primary" type="button" onClick={onSubmitSpeech}>
                  发表感想
                </button>
              </div>
            ) : (
              <p>{speeches[seat]}</p>
            )
          ) : (
            <p>{speeches[seat] ?? '正在酝酿感想…'}</p>
          )}
        </article>
      ))}
      <button className="button" type="button" onClick={onEnd}>
        结束赛后环节
      </button>
    </div>
  );
}

export function PostmortemHistory({
  history,
  label,
}: {
  history: PostmortemEntry[];
  label: (seat: number) => string;
}) {
  if (history.length === 0) return null;
  return (
    <ol className="postmortem__history">
      {history.map((entry, index) => (
        <li key={`${entry.seat}-${entry.target}-${index}`}>
          <strong>
            {label(entry.seat)} 问 {label(entry.target)}：
          </strong>
          {entry.question}
          <p>
            <span className="postmortem__answer-tag">答</span>
            {entry.answer}
          </p>
        </li>
      ))}
    </ol>
  );
}
