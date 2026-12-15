import { useState } from 'react';

/**
 * 投票输入（RFC-012 AC-11 的「发言 → 投票」；RFC-022 §7 的警下投票复用同一套按钮）。
 *
 * 用一组按钮而不是下拉框：键盘可直接 Tab + Enter，读屏也能读出每个目标。
 */
export function VoteInput({
  targets,
  allowAbstain,
  onVote,
  title = '投票',
  hint,
  abstainLabel = '弃权',
}: {
  /** 允许投的席位：重投时只有并列者（来自投影的 `legalTargets`）。 */
  targets: number[];
  /** 重投不能弃权（RUL-2 / RFC-022 的警长重投）。 */
  allowAbstain: boolean;
  onVote: (target: number) => void | Promise<void>;
  /** 面板标题。警长投票传「警下投票」/「警长重投」。 */
  title?: string;
  /** 面板说明。 */
  hint?: string;
  abstainLabel?: string;
}) {
  const [submitting, setSubmitting] = useState<number | null>(null);
  const submit = async (target: number): Promise<void> => {
    if (submitting !== null) return;
    setSubmitting(target);
    try {
      await onVote(target);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <section className="vote" aria-label={title}>
      <h2>{title}</h2>
      {hint === undefined ? null : <p className="vote__hint">{hint}</p>}
      <ul className="vote__list">
        {targets.map((seat) => (
          <li key={seat}>
            <button
              type="button"
              className="button"
              onClick={() => void submit(seat)}
              disabled={submitting !== null}
            >
              {submitting === seat ? '提交中…' : `投 ${seat} 号`}
            </button>
          </li>
        ))}
      </ul>
      {allowAbstain ? (
        <button
          type="button"
          className="button"
          onClick={() => void submit(-1)}
          disabled={submitting !== null}
        >
          {submitting === -1 ? '提交中…' : abstainLabel}
        </button>
      ) : null}
    </section>
  );
}

/** 提交成功后的锁定回执：不留下还能点的按钮，玩家能确认这一票投给了谁。 */
export function VoteReceipt({ target }: { target: number | 'abstain' }) {
  const text =
    target === 'abstain'
      ? '你已选择弃权，投票已锁定，不可更改。'
      : `你已投给 ${target} 号，投票已锁定，不可更改。`;
  return (
    <section className="vote vote--receipt" aria-label="投票回执">
      <h2>投票已提交</h2>
      <p role="status">{text}</p>
    </section>
  );
}
