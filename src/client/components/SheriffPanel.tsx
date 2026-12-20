import { useEffect, useState } from 'react';

import type { SheriffElectionView } from '@shared/project';
import type { SpeechDirection } from '@shared/domain';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { SheriffOrderOption } from '../game-state';
import { directionLabel, rotateAlive } from '../game-state';
import { CharacterAvatar } from './CharacterAvatar';
import { TargetPicker } from './TargetPicker';
import { VoteInput } from './VoteInput';

/**
 * RFC-022 §7 / RFC-033 §2.5 的警长竞选与警徽操作面板。
 *
 * - 警下投票 / 重投复用 `VoteInput`（带头像两步确认）；
 * - `SheriffOrderPicker` 展示顺/逆时针的前 3 位发言顺序弧线预览（AC-10）；
 * - `BadgeTransferPanel` 升级为带头像两步防误触（支持移交或确认撕徽，AC-9）。
 */

function seatNames(seats: readonly number[]): string {
  return seats.length === 0 ? '还没有人' : seats.map((seat) => `${seat} 号`).join('、');
}

/** `DAY_SHERIFF_SIGNUP`：上警 / 不上警。 */
export function SheriffSignup({
  election,
  selfSeat,
  onSignup,
}: {
  election: SheriffElectionView;
  selfSeat: number;
  onSignup: (run: boolean) => void;
}) {
  const own = election.signups.find((entry) => entry.seat === selfSeat);
  const runSeats = election.signups
    .filter((entry) => entry.run)
    .map((entry) => entry.seat)
    .sort((a, b) => a - b);
  const stayedSeats = election.signups
    .filter((entry) => !entry.run)
    .map((entry) => entry.seat)
    .sort((a, b) => a - b);

  return (
    <section className="sheriff" aria-label="上警表态">
      <h2>上警表态</h2>
      <p className="sheriff__hint">
        所有人同时举手表态，不是轮流；表态结束后，上警的人再依次做竞选发言，没上警的人留在警下投票。
      </p>
      {own === undefined ? (
        <div className="sheriff__actions">
          <button type="button" className="button button--primary" onClick={() => onSignup(true)}>
            上警
          </button>
          <button type="button" className="button" onClick={() => onSignup(false)}>
            不上警
          </button>
        </div>
      ) : (
        <p className="sheriff__status" role="status">
          你选择了{own.run ? '上警' : '不上警'}，等待其他人表态。
        </p>
      )}
      <dl className="sheriff__facts">
        <div>
          <dt>已表态</dt>
          <dd>{election.signups.length} 人</dd>
        </div>
        <div>
          <dt>警上</dt>
          <dd>{seatNames(runSeats)}</dd>
        </div>
        <div>
          <dt>警下</dt>
          <dd>{seatNames(stayedSeats)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** `DAY_SHERIFF_WITHDRAW`：退水 / 不退水（仅候选人）。 */
export function SheriffWithdraw({
  candidates,
  withdrawn,
  selfSeat,
  decided,
  onWithdraw,
}: {
  candidates: number[];
  withdrawn: number[];
  selfSeat: number;
  decided: boolean | undefined;
  onWithdraw: (withdraw: boolean) => void;
}) {
  const isCandidate = candidates.includes(selfSeat);
  const remaining = candidates.filter((seat) => !withdrawn.includes(seat)).sort((a, b) => a - b);
  const withdrawnSeats = [...withdrawn].sort((a, b) => a - b);

  return (
    <section className="sheriff" aria-label="退水表态">
      <h2>退水表态</h2>
      <p className="sheriff__hint">退水就是放弃竞选，退水的人也没有警长投票权。</p>
      {!isCandidate ? (
        <p className="sheriff__status">你没有上警，这一轮不用退水。</p>
      ) : decided !== undefined ? (
        <p className="sheriff__status" role="status">
          你选择了{decided ? '退水' : '不退水'}，等待其他人表态。
        </p>
      ) : (
        <div className="sheriff__actions">
          <button type="button" className="button button--primary" onClick={() => onWithdraw(true)}>
            退水
          </button>
          <button type="button" className="button" onClick={() => onWithdraw(false)}>
            不退水
          </button>
        </div>
      )}
      <dl className="sheriff__facts">
        <div>
          <dt>仍在警上</dt>
          <dd>{seatNames(remaining)}</dd>
        </div>
        <div>
          <dt>已退水</dt>
          <dd>{seatNames(withdrawnSeats)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** `DAY_SHERIFF_VOTE` / `DAY_SHERIFF_RUNOFF`：警下投票（复用两步确认 `VoteInput`）。 */
export function SheriffVoteInput({
  election,
  selfSeat,
  onVote,
  characters,
}: {
  election: SheriffElectionView;
  selfSeat: number;
  onVote: (target: number) => void;
  characters?: CharacterAssignment;
}) {
  const runoff = election.phase === 'runoff' || election.runoff.length > 0;
  const eligible = runoff
    ? election.runoff
    : election.candidates.filter((seat) => !election.withdrawn.includes(seat));
  const targets = eligible
    .filter((seat) => seat !== selfSeat)
    .slice()
    .sort((a, b) => a - b);

  return (
    <VoteInput
      title={runoff ? '警长重投' : '警下投票'}
      hint={
        runoff
          ? '平票重投：只能投并列者，且不能弃权。'
          : '只有没上警的玩家能投票；候选人不可投，也可以弃权。'
      }
      targets={targets}
      allowAbstain={!runoff}
      onVote={onVote}
      {...(characters === undefined ? {} : { characters })}
    />
  );
}

const DEFAULT_SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** 计算警长选序的前 3 位发言顺序预览（按存活席位或完整 9 席兜底）。 */
export function previewOrderSeats(
  option: SheriffOrderOption,
  aliveSeats?: readonly number[],
): number[] {
  const pool = aliveSeats !== undefined && aliveSeats.length > 0 ? aliveSeats : [...DEFAULT_SEATS];
  return rotateAlive(pool, option.startSeat, option.direction).slice(0, 3);
}

/** `DAY_SHERIFF_ORDER`：警长决定今天的发言起点与方向（含前 3 位顺序预览）。 */
export function SheriffOrderPicker({
  options,
  onChoose,
  aliveSeats,
  characters,
}: {
  options: SheriffOrderOption[];
  onChoose: (startSeat: number, direction: SpeechDirection) => void;
  aliveSeats?: readonly number[];
  characters?: CharacterAssignment;
}) {
  return (
    <section className="sheriff" aria-label="警长定序">
      <h2>决定发言顺序</h2>
      <p className="sheriff__hint">
        你是警长：选今天从谁开始、按哪个方向轮。夜里死一个人就从死者旁边开始，平安夜或多死就从你旁边开始。
      </p>
      {options.length === 0 ? (
        <p className="sheriff__status">现在没有可选的发言顺序。</p>
      ) : (
        <ul className="order__list">
          {options.map((option) => {
            const preview = previewOrderSeats(option, aliveSeats);
            const arrow = option.direction === 'clockwise' ? '↻' : '↺';
            return (
              <li key={`${option.startSeat}-${option.direction}`} className="order__item">
                <button
                  type="button"
                  className="button order__card"
                  aria-label={`从 ${option.startSeat} 号开始（${directionLabel(option.direction)}）`}
                  onClick={() => onChoose(option.startSeat, option.direction)}
                >
                  <span className="order__title">
                    <span className="order__arrow" aria-hidden="true">
                      {arrow}
                    </span>
                    从 {option.startSeat} 号开始（{directionLabel(option.direction)}）
                  </span>
                </button>
                <div
                  className="order__preview"
                  aria-label={`前三位发言顺序：${preview.map((seat) => `${seat}号`).join('、')}`}
                >
                  {preview.map((seat, index) => {
                    const character = characterForSeat(characters, seat);
                    return (
                      <span key={seat} className="order__step" data-char={character.id}>
                        {index > 0 ? (
                          <span className="order__sep" aria-hidden="true">
                            →
                          </span>
                        ) : null}
                        <CharacterAvatar seat={seat} character={character} size="xs" />
                        <span className="order__seat">
                          {seat}号 {character.name}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** `DAY_BADGE_TRANSFER`：死亡警长移交警徽 / 撕徽（两步防误触，AC-9）。 */
export function BadgeTransferPanel({
  targets,
  onTransfer,
  characters,
}: {
  /** 可以接任的存活玩家（不含自己）。 */
  targets: number[];
  onTransfer: (target: number | 'tear') => void;
  characters?: CharacterAssignment;
}) {
  const [choice, setChoice] = useState<number | 'tear' | null>(null);

  useEffect(() => {
    if (typeof choice === 'number' && !targets.includes(choice)) setChoice(null);
  }, [choice, targets]);

  return (
    <section className="sheriff badge-transfer" aria-label="移交警徽">
      <h2>移交警徽</h2>
      <p className="sheriff__hint">
        你作为警长已经出局。先选择接任警徽的玩家或「撕掉警徽」，再点击确认提交。
      </p>
      <TargetPicker
        targets={targets}
        {...(characters === undefined ? {} : { characters })}
        selected={typeof choice === 'number' ? choice : null}
        onSelect={(seat) => setChoice(seat)}
        candidatePrefix="移交给"
        extraOption={{
          label: '撕掉警徽',
          selected: choice === 'tear',
          danger: true,
          onClick: () => setChoice('tear'),
        }}
        confirmDanger={choice === 'tear'}
        confirmDisabled={choice === null}
        confirmLabel={
          choice === null
            ? '请先选择接任者或撕徽'
            : choice === 'tear'
              ? '确认撕掉警徽'
              : `确认移交给 ${choice} 号`
        }
        onConfirm={() => {
          if (choice === null) return;
          const next = choice;
          setChoice(null);
          onTransfer(next);
        }}
        onCancelSelection={() => setChoice(null)}
      />
    </section>
  );
}
