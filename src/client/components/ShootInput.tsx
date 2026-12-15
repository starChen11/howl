/**
 * 出局后的开枪选择（RFC-012 AC-11 的延伸）。
 *
 * 出局后要自己决定开不开枪。这个决定属于玩家——哪怕他已经死了，
 * 所以它和发言/投票一样走输入通道，而不是让 AI 代打。
 */
export function ShootInput({
  targets,
  onShoot,
}: {
  targets: number[];
  onShoot: (target: number | null) => void;
}) {
  const [confirming, setConfirming] = useState<number | null>(null);

  return (
    <section className="shoot" aria-label="开枪">
      <p className="shoot__hint">你出局了，但可以开枪带走一个人。</p>
      {confirming === null ? (
        <div className="shoot__buttons">
          {targets.map((seat) => (
            <button key={seat} type="button" className="button" onClick={() => setConfirming(seat)}>
              开枪带走 {seat} 号
            </button>
          ))}
          <button type="button" className="button" onClick={() => onShoot(null)}>
            不开枪
          </button>
        </div>
      ) : (
        <div className="shoot__buttons" role="group" aria-label="确认开枪">
          <p>确认开枪带走 {confirming} 号？</p>
          <button
            type="button"
            className="button button--danger"
            onClick={() => {
              const seat = confirming;
              setConfirming(null);
              onShoot(seat);
            }}
          >
            确认开枪
          </button>
          <button type="button" className="button" onClick={() => setConfirming(null)}>
            取消
          </button>
        </div>
      )}
    </section>
  );
}
import { useState } from 'react';
