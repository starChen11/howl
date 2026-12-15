import type { ThoughtEntry } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

import { localizeChoiceText } from '../replay-labels';

/**
 * 单条推理（RFC-014 §2.3）。
 *
 * 只展示结构化 `reason` 与 `claim`——这是「AI 真的在推理」的唯一可信证据。
 */
export function ThoughtCard({ thought, when }: { thought: ThoughtEntry; when: string }) {
  const role = thought.claim?.role;
  const roleLabel = role === undefined ? '—' : (ROLE_LABELS[role] ?? role);
  return (
    <article className="thought" aria-label={`${thought.seat} 号在${when}的推理`}>
      <header className="thought__header">
        <span className="thought__seat">{thought.seat} 号</span>
        <span className="thought__kind">
          {thought.kind === 'speech' ? '发言' : thought.kind === 'vote' ? '投票' : '夜间行动'}
        </span>
      </header>
      <p className="thought__when">{when}</p>
      <p className="thought__reason">{thought.reason}</p>
      {thought.chose === '' ? null : (
        <p className="thought__chose">选择：{localizeChoiceText(thought.chose)}</p>
      )}
      {thought.claim === undefined ? null : (
        <p className="thought__claim">
          声称：
          {roleLabel}
          {thought.claim.checks === undefined || thought.claim.checks.length === 0
            ? ''
            : `；查验 ${thought.claim.checks
                .map((check) => `${check.target} 号是${check.result === 'wolf' ? '狼' : '好人'}`)
                .join('、')}`}
          {thought.claim.accuses === undefined || thought.claim.accuses.length === 0
            ? ''
            : `；指认 ${thought.claim.accuses.map((accuse) => `${accuse.target} 号`).join('、')}`}
        </p>
      )}
    </article>
  );
}
