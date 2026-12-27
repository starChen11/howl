import { ROLE_LABELS } from '@shared/terms';
import { formatHalfVotes } from '@shared/votes';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { CharacterAvatar } from './CharacterAvatar';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import {
  entryLabel,
  speechStatus,
  recordedThought,
  tallyOf,
  type BallotEntry,
  type focusOf,
} from '../replay-evidence';
import { ThoughtCompareCard } from './ThoughtCompareCard';
import { VoteBarSummary } from './VoteBarSummary';

function BallotDetails({ snapshot, entry }: { snapshot: ReplaySnapshot; entry: BallotEntry }) {
  const { sheriffSeat, votes, opensPk } = entry.evidence;
  const totals = tallyOf(entry.evidence);
  const reasons = votes.map((v) => recordedThought(snapshot, entry, v.thoughtSeq));
  const empty = reasons.every((t) => !t);
  return (
    <section className="ballot" aria-label="放逐票型">
      <div className="ballot__meta">
        <h3>
          {entry.phase === 'DAY_VOTE_RUNOFF' ? '平票重投' : '放逐投票'}
          {opensPk ? ' · 平票后再发言' : null}
        </h3>
        <p className="ballot__badge">
          {totals === null
            ? '记录不完整，无法核验票权。这里只列原票。'
            : sheriffSeat === null
              ? '当时没有警长'
              : `当时的警长为 ${sheriffSeat} 号 · 警长票计 1.5 票`}
        </p>
      </div>
      {totals === null ? null : totals.length === 0 ? (
        <p>这一轮无人得票。</p>
      ) : (
        <VoteBarSummary items={totals} ariaLabel="折算结果" />
      )}
      <h4 className="ballot__list-heading">逐票记录</h4>
      <ul className={'ballot__votes' + (empty ? ' ballot__votes--compact' : '')}>
        {votes.map((vote, i) => {
          const why = reasons[i];
          const abstain = vote.target === 'abstain';
          return (
            <li key={i} className="ballot__vote">
              <span>
                {vote.seat} 号{abstain ? '弃权' : `投 ${vote.target} 号`}
              </span>
              {abstain ? (
                <small>不计分</small>
              ) : totals && vote.halfVotes !== undefined ? (
                <small>{formatHalfVotes(vote.halfVotes)} 票</small>
              ) : null}
              {empty ? null : (
                <span className="ballot__reason">{why?.reason ?? '未记录投票动机'}</span>
              )}
            </li>
          );
        })}
      </ul>
      {votes.length === 0 ? (
        <p>没有留下逐票记录。</p>
      ) : empty ? (
        <p className="replay-focus__note">本轮没有可核实的投票动机。</p>
      ) : null}
    </section>
  );
}

export interface ReplayFocusProps {
  snapshot: ReplaySnapshot;
  selectedEntry: TimelineEntry | undefined;
  characters: CharacterAssignment;
  initial: boolean;
  onFollow: (seq: number, trigger: HTMLButtonElement) => void;
  onBack: () => void;
  backLabel: string | undefined;
}

export function ReplayFocus({
  snapshot,
  characters,
  selectedEntry: entry,
  initial,
  onFollow,
  onBack,
  backLabel,
  focus,
}: ReplayFocusProps & { focus: ReturnType<typeof focusOf> }) {
  const { speech, other, ballot, thought, linked, previous } = focus;
  const status = entry && speechStatus(entry, snapshot);
  const unavailable = status === 'system' || status === 'uncertain';
  const proof = unavailable ? undefined : entry?.evidence;
  const showBallot = linked && entry !== linked;
  const person =
    proof?.kind === 'exile' ? snapshot.seats.find((seat) => seat.seat === proof.seat) : undefined;
  const profile = person ? characterForSeat(characters, person.seat) : undefined;
  const showPreview = initial && !other && previous && previous !== speech;
  const showOutcome = proof?.kind === 'end' || (initial && !speech && !ballot);
  const title =
    proof?.kind === 'exile'
      ? `${proof.seat} 号被放逐`
      : proof?.kind === 'ballot'
        ? proof.opensPk
          ? '平票，进入 PK 发言'
          : '本轮票型'
        : proof?.kind === 'speech'
          ? speech === entry
            ? `${proof.seat} 号的原话`
            : `已选 ${proof.seat} 号发言`
          : proof?.kind === 'end'
            ? '对局结束'
            : status === 'system'
              ? '系统代发'
              : status === 'uncertain'
                ? '来源存疑'
                : '当前记录';
  return (
    <section tabIndex={-1} className="replay-focus" aria-label="节点详情">
      <header className="replay-focus__head">
        {profile && person ? (
          <CharacterAvatar character={profile} seat={person.seat} size="md" />
        ) : null}
        <div className="replay-focus__title">
          <span className="replay-focus__date">
            {entry ? `${entryLabel(entry)} · #${entry.seq}` : '终局'}
          </span>
          <h2>{title}</h2>
          {profile && person ? (
            <span className="replay-focus__who">
              {profile.name} · {person.roleLabel}
            </span>
          ) : null}
        </div>
        {backLabel ? (
          <button type="button" className="button" onClick={onBack}>
            返回{backLabel}
          </button>
        ) : null}
      </header>
      {proof === undefined ? (
        <p className="replay-focus__body">{entry?.text ?? '没有可回看的时间线。'}</p>
      ) : null}
      {proof?.kind === 'exile' && !linked ? <p>缺少与这次放逐对应的唱票记录。</p> : null}
      {showOutcome ? (
        <p className="replay-focus__result">
          {snapshot.result === 'wolf' ? ROLE_LABELS.wolf : '好人'}阵营胜利 · {snapshot.winCondition}
        </p>
      ) : null}
      {initial && !ballot && !speech ? <p>没有可核实的发言对照或放逐唱票。</p> : null}
      {!initial && proof === undefined ? (
        <p className="replay-focus__note">
          {unavailable ? '没有与这次发言对应的 AI 动机记录。' : '该条没有独立的发言或票型记录。'}
        </p>
      ) : null}
      {speech ? (
        <div className="replay-focus__comparison">
          {other ? (
            <h3>
              另一段回顾 · {entryLabel(speech)} · {speech.evidence.seat} 号
            </h3>
          ) : speech !== entry ? (
            <h3>投票前的发言 · {entryLabel(speech)}</h3>
          ) : null}
          <ThoughtCompareCard
            seat={speech.evidence.seat}
            seatInfo={snapshot.seats.find((seat) => seat.seat === speech.evidence.seat)}
            characters={characters}
            when={entryLabel(speech)}
            key={speech.seq}
            publicSpeech={speech.evidence.text}
            preview={initial}
            thought={thought}
          />
        </div>
      ) : null}
      {linked && !previous ? (
        <p className="replay-focus__note">本轮投票前没有可核实的原话。</p>
      ) : null}
      {showBallot || previous ? (
        <div className="replay-focus__links">
          {showBallot && linked ? (
            <button
              type="button"
              className="button button--primary"
              onClick={(e) => onFollow(linked.seq, e.currentTarget)}
            >
              查看本轮票型
            </button>
          ) : null}
          {previous ? (
            <button
              type="button"
              className="button"
              onClick={(e) => onFollow(previous.seq, e.currentTarget)}
            >
              回看投票前原话 · {previous.evidence.seat}号
            </button>
          ) : null}
        </div>
      ) : null}
      {ballot ? (
        <>
          {linked !== ballot ? <h3>另一段回顾 · 首轮放逐唱票 · {entryLabel(ballot)}</h3> : null}
          <BallotDetails entry={ballot} snapshot={snapshot} />
        </>
      ) : null}
      {showPreview && previous ? (
        <figure className="replay-focus__preview">
          <figcaption>投票前最后一句 · {previous.evidence.seat} 号</figcaption>
          <blockquote>{previous.evidence.text}</blockquote>
        </figure>
      ) : null}
    </section>
  );
}
