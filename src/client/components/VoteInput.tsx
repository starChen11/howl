import { useEffect, useRef, useState } from 'react';

import type { Ballot } from '../ballot';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';
import { TargetPicker } from './TargetPicker';

/**
 * 投票输入（RFC-012 AC-11 / RFC-022 警下投票 / RFC-033 AC-9 带头像两步确认）。
 *
 * 先点选带萌系头像的候选卡（高亮选中），再点确认按钮提交，防止单点误触；
 * 弃权作为次级按钮独立排布（重投时隐藏）。
 */
export function VoteInput({
  targets,
  allowAbstain,
  onVote,
  characters,
  title = '投票',
  hint,
  abstainLabel = '弃权',
  locked = false,
}: {
  /** 允许投的席位：重投时只有并列者（来自投影的 `legalTargets`）。 */
  targets: number[];
  /** 重投不能弃权（RUL-2 / RFC-022 的警长重投）。 */
  allowAbstain: boolean;
  onVote: (target: number) => void | Promise<void>;
  characters?: CharacterAssignment;
  /** 面板标题。警长投票传「警下投票」/「警长重投」。 */
  title?: string;
  /** 面板说明。 */
  hint?: string;
  abstainLabel?: string;
  locked?: boolean;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState<number | null>(null);
  const inFlight = useRef(false);
  const validSelection = selected !== null && targets.includes(selected);

  useEffect(() => {
    if (selected !== null && !targets.includes(selected)) setSelected(null);
  }, [selected, targets]);

  const submit = async (target: number): Promise<void> => {
    if (locked || inFlight.current || (target === -1 ? !allowAbstain : !targets.includes(target)))
      return;
    inFlight.current = true;
    setSubmitting(target);
    try {
      await onVote(target);
      setSelected(null);
    } finally {
      inFlight.current = false;
      setSubmitting(null);
    }
  };

  return (
    <section className="vote" data-ballot-actions aria-label={title}>
      <h2>{title === '投票' ? '你要投给谁？' : title}</h2>
      {hint === undefined ? null : <p className="vote__hint">{hint}</p>}
      <p className="vote__rule">{allowAbstain ? '确认后不可更改' : '平票重投 · 不能弃权'}</p>
      <TargetPicker
        targets={targets}
        {...(characters === undefined ? {} : { characters })}
        selected={selected}
        onSelect={setSelected}
        candidatePrefix="投"
        disabled={locked || submitting !== null}
        confirmDisabled={!validSelection}
        confirmLabel={
          submitting !== null && submitting > 0
            ? '提交中…'
            : !validSelection
              ? '请先选择投票目标'
              : `确认投给 ${selected} 号`
        }
        onConfirm={() => {
          if (selected !== null) void submit(selected);
        }}
        secondaryActions={
          allowAbstain
            ? [
                {
                  label: submitting === -1 ? '提交中…' : abstainLabel,
                  onClick: () => void submit(-1),
                },
              ]
            : []
        }
      />
    </section>
  );
}

/** 提交成功后的锁定回执：不留下还能点的按钮，玩家能确认这一票投给了谁。 */
export function VoteReceipt({
  target,
  characters,
}: {
  target: number | 'abstain';
  characters?: CharacterAssignment;
}) {
  const text =
    target === 'abstain'
      ? '你已选择弃权，投票已锁定，不可更改。'
      : `你已投给 ${target} 号，投票已锁定，不可更改。`;
  const character =
    target === 'abstain' || characters === undefined ? null : characterForSeat(characters, target);

  return (
    <section className="vote vote--receipt" aria-label="投票回执">
      <h2>投票已提交</h2>
      <div className="vote__receipt-row">
        {character === null || target === 'abstain' ? null : (
          <CharacterAvatar seat={target} character={character} size="xs" />
        )}
        <p role="status">{text}</p>
      </div>
    </section>
  );
}

export function sheriffVoteCopy(runoff: boolean) {
  return {
    title: runoff ? '警长重投' : '警下投票',
    hint: runoff
      ? '平票重投：只能投并列者，且不能弃权。'
      : '只有没上警的玩家能投票，候选人无投票权。也可以弃权。',
  };
}

export function BallotPanel({
  ballot,
  characters,
  voiceActive,
  blocked,
  recheck,
  onSubmit,
}: {
  ballot: Ballot;
  characters: CharacterAssignment;
  voiceActive: boolean;
  blocked: boolean;
  recheck: () => Promise<void>;
  onSubmit: (action: Record<string, unknown>) => Promise<void>;
}) {
  if (ballot.stage === 'received' && ballot.receipt) {
    return <VoteReceipt target={ballot.receipt.target} characters={characters} />;
  }
  if (ballot.stage === 'checking')
    return (
      <section className="vote" data-ballot-actions aria-label="核对选票">
        <p role="status">正在核对是否收到你的票，暂时不能改投。</p>
        <button type="button" className="button" onClick={() => void recheck()}>
          重新核对
        </button>
      </section>
    );
  if (ballot.stage === 'inactive') return null;
  if (blocked)
    return (
      <p className="input__hint" role="status">
        {voiceActive ? '听完或快进后，就能投票' : '关闭结果提示后，就能投票'}
      </p>
    );
  return (
    <VoteInput
      key={ballot.key}
      {...(ballot.type === 'SHERIFF_VOTE' ? sheriffVoteCopy(ballot.runoff) : {})}
      targets={ballot.targets}
      allowAbstain={ballot.allowAbstain}
      locked={ballot.stage === 'sending'}
      characters={characters}
      onVote={(target) =>
        onSubmit({ type: ballot.type, target: target === -1 ? 'abstain' : target })
      }
    />
  );
}
