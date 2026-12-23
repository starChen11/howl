import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';

export interface SecondaryPickerAction {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export interface ExtraPickerOption {
  label: string;
  selected: boolean;
  danger?: boolean;
  onClick: () => void;
}

/**
 * 统一防误触的带头像「点选 → 确认」目标选择面板（RFC-033 §2.5 / AC-9）。
 *
 * - 单点候选头像只更新高亮选中态（`aria-pressed` + `.target-card--selected`），绝不直接提交；
 * - 点击底部确认按钮才真正触发 `onConfirm`；
 * - 弃权 / 不用药 / 不开枪等次级动作独立排布，视觉清晰区隔。
 */
export function TargetPicker({
  targets,
  characters,
  selected,
  onSelect,
  onConfirm,
  confirmLabel,
  confirmDisabled = false,
  confirmDanger = false,
  disabled = false,
  candidatePrefix = '选',
  extraOption,
  secondaryActions = [],
  onCancelSelection,
}: {
  targets: number[];
  characters?: CharacterAssignment;
  selected: number | null;
  onSelect: (seat: number) => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirmDisabled?: boolean;
  confirmDanger?: boolean;
  disabled?: boolean;
  /** 候选卡可访问名称前缀（如「投」「查验」「用毒药毒」「开枪带走」「移交给」）。 */
  candidatePrefix?: string;
  /** 参与同一两步确认的特殊选项（例如「撕掉警徽」）。 */
  extraOption?: ExtraPickerOption;
  /** 独立排布的次级动作（例如「弃权」「不用药」「不开枪」「用解药救 N 号」）。 */
  secondaryActions?: SecondaryPickerAction[];
  /** 可选取消当前选中项按钮。 */
  onCancelSelection?: () => void;
}) {
  return (
    <div className="target-picker">
      <ul className="target-picker__grid">
        {targets.map((seat) => {
          const character = characterForSeat(characters, seat);
          const isSelected = selected === seat;
          return (
            <li key={seat} className="target-picker__item" data-char={character.id}>
              <button
                type="button"
                className={`button target-card${isSelected ? ' button--selected target-card--selected' : ''}`}
                aria-pressed={isSelected}
                aria-label={`${candidatePrefix} ${seat} 号`}
                disabled={disabled}
                onClick={() => onSelect(seat)}
              >
                <CharacterAvatar seat={seat} character={character} size="xs" />
                <span className="target-card__info">
                  <strong className="target-card__seat">
                    <span className="target-card__verb">{candidatePrefix} </span>
                    {seat} 号
                  </strong>
                  <span className="target-card__nick">{character.name}</span>
                </span>
              </button>
            </li>
          );
        })}
        {extraOption === undefined ? null : (
          <li className="target-picker__item">
            <button
              type="button"
              className={`button target-card${extraOption.danger === true ? ' button--danger' : ''}${
                extraOption.selected ? ' button--selected target-card--selected' : ''
              }`}
              aria-pressed={extraOption.selected}
              disabled={disabled}
              onClick={extraOption.onClick}
            >
              <span className="target-card__seat">{extraOption.label}</span>
            </button>
          </li>
        )}
      </ul>

      <div className="target-picker__bar">
        <button
          type="button"
          className={`button ${confirmDanger ? 'button--danger' : 'button--primary'} target-picker__confirm`}
          disabled={disabled || confirmDisabled}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        {onCancelSelection === undefined ||
        (selected === null && extraOption?.selected !== true) ? null : (
          <button type="button" className="button" disabled={disabled} onClick={onCancelSelection}>
            取消
          </button>
        )}
        {secondaryActions.length === 0 ? null : (
          <div className="target-picker__secondary">
            {secondaryActions.map((action) => (
              <button
                key={action.label}
                type="button"
                className={`button${action.danger === true ? ' button--danger' : ''}`}
                disabled={disabled || action.disabled === true}
                onClick={action.onClick}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
