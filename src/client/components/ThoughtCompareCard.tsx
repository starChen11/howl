import type { ReplaySeat, ThoughtEntry } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { localizeChoiceText } from '../replay-labels';
import { CharacterAvatar } from './CharacterAvatar';

/**
 * 「嘴上发言 vs 内心 OS」双气泡对照卡（RFC-034 §2.2 / AC-2 / AI-5）。
 *
 * 严格约束（AI-5）：
 * 内心 OS 气泡只读取结构化载荷的 `thought.reason`（外加可选 `chose` / `claim`），
 * 绝不读取或展示模型的隐藏思维链字段。
 */
export function ThoughtCompareCard({
  seat,
  seatInfo,
  when,
  publicSpeech,
  thought,
  characters,
}: {
  seat: number;
  seatInfo?: ReplaySeat | undefined;
  when: string;
  publicSpeech?: string | null;
  thought: ThoughtEntry | null;
  characters?: CharacterAssignment;
}) {
  const profile = characterForSeat(characters, seat);
  const claimRole = thought?.claim?.role;
  const claimRoleLabel = claimRole === undefined ? null : (ROLE_LABELS[claimRole] ?? claimRole);

  return (
    <article
      className="os-compare"
      data-char={profile.id}
      aria-label={`${seat} 号在${when}的发言与内心 OS 对照`}
    >
      <header className="os-compare__head">
        <CharacterAvatar
          seat={seat}
          character={profile}
          size="sm"
          dead={seatInfo?.alive === false}
        />
        <div className="os-compare__meta">
          <span className="os-compare__name">
            <strong>{seat}号</strong>
            <span aria-hidden="true"> · </span>
            <span>{profile.name}</span>
          </span>
          <span className="os-compare__sub">
            {seatInfo === undefined ? null : <span>{seatInfo.roleLabel}</span>}
            {seatInfo?.personaLabel === null || seatInfo?.personaLabel === undefined ? null : (
              <span> · {seatInfo.personaLabel}</span>
            )}
            <span> · {when}</span>
          </span>
        </div>
      </header>

      {publicSpeech === undefined || publicSpeech === null || publicSpeech.trim() === '' ? null : (
        <div className="os-compare__bubble os-compare__bubble--public">
          <span className="os-compare__label">嘴上发言</span>
          <p className="os-compare__body">{publicSpeech}</p>
        </div>
      )}

      {thought === null ? (
        <div className="os-compare__bubble os-compare__bubble--empty">
          <span className="os-compare__label">内心 OS</span>
          <p className="os-compare__body">该节点无 AI 内心独白（真人回合或公开系统事件）。</p>
        </div>
      ) : (
        <div className="os-compare__bubble os-compare__bubble--os">
          <span className="os-compare__label">
            💭 内心 OS（
            {thought.kind === 'speech' ? '发言' : thought.kind === 'vote' ? '投票' : '夜间行动'}）
          </span>
          <p className="os-compare__body">{thought.reason}</p>
          {thought.chose === '' ? null : (
            <p className="os-compare__extra">决策选择：{localizeChoiceText(thought.chose)}</p>
          )}
          {thought.claim === undefined ? null : (
            <p className="os-compare__extra">
              对外声称：{claimRoleLabel ?? '—'}
              {thought.claim.checks === undefined || thought.claim.checks.length === 0
                ? ''
                : `；查验 ${thought.claim.checks
                    .map(
                      (check) => `${check.target} 号是${check.result === 'wolf' ? '狼' : '好人'}`,
                    )
                    .join('、')}`}
              {thought.claim.accuses === undefined || thought.claim.accuses.length === 0
                ? ''
                : `；指认 ${thought.claim.accuses.map((accuse) => `${accuse.target} 号`).join('、')}`}
            </p>
          )}
        </div>
      )}
    </article>
  );
}
