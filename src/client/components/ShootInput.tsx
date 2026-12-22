import { useEffect, useState } from 'react';

import type { CharacterAssignment } from '../characters/roster';
import { TargetPicker } from './TargetPicker';

// 遗言框卸载后，把焦点交给说明区，不让上一轮的按键直接选人。
// 已经在查记录、菜单或确认出局消息时不抢焦点。
function focusChoice(area: HTMLElement | null) {
  if (
    area &&
    document.activeElement === document.body &&
    !area.closest('[inert]') &&
    !document.querySelector('[data-dialog-layer]')
  ) {
    area.focus({ preventScroll: true });
  }
}

/**
 * 出局后的开枪选择（RFC-012 AC-11 / RFC-026 AC-10 / RFC-033 AC-9）。
 *
 * 统一走带头像「点选 → 确认开枪」防误触面板；支持取消重选与独立「不开枪」按钮。
 */
export function ShootInput({
  targets,
  onShoot,
  characters,
}: {
  targets: number[];
  onShoot: (target: number | null) => void;
  characters?: CharacterAssignment;
}) {
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (selected !== null && !targets.includes(selected)) setSelected(null);
  }, [selected, targets]);

  return (
    <section className="shoot" aria-label="开枪" tabIndex={-1} ref={focusChoice}>
      <p className="shoot__hint">
        {selected === null
          ? '你出局了，但可以开枪带走一个人。先选目标再确认开枪。'
          : `已选中 ${selected} 号，点击「确认开枪」提交或「取消」重选。`}
      </p>
      <TargetPicker
        targets={targets}
        {...(characters === undefined ? {} : { characters })}
        selected={selected}
        onSelect={setSelected}
        candidatePrefix="开枪带走"
        confirmDanger
        confirmDisabled={selected === null}
        confirmLabel="确认开枪"
        onConfirm={() => {
          if (selected === null) return;
          const seat = selected;
          setSelected(null);
          onShoot(seat);
        }}
        onCancelSelection={() => setSelected(null)}
        secondaryActions={[{ label: '不开枪', onClick: () => onShoot(null) }]}
      />
    </section>
  );
}
