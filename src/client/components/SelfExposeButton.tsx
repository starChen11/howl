import { useState } from 'react';

import { ROLE_LABELS } from '@shared/terms';

/**
 * 紧凑角落自曝胶囊（RFC-005 / RFC-033 §2.5 / AC-10）。
 *
 * 从整屏横条收束为紧凑危险胶囊，保留两步确认与仅存活狼队白天可见规则。
 */
export function SelfExposeButton({ onExpose }: { onExpose: () => void }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <div className="self-expose">
        <button
          type="button"
          className="button button--danger self-expose__pill"
          onClick={() => setConfirming(true)}
        >
          自曝身份（{ROLE_LABELS.wolf}）
        </button>
      </div>
    );
  }

  return (
    <div className="self-expose self-expose--confirming" role="group" aria-label="确认自曝">
      <span className="self-expose__hint">自曝会让白天立即结束、投票取消。</span>
      <div className="self-expose__actions">
        <button type="button" className="button button--danger" onClick={onExpose}>
          确认自曝
        </button>
        <button type="button" className="button" onClick={() => setConfirming(false)}>
          取消
        </button>
      </div>
    </div>
  );
}
