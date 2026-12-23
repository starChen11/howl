import type { GameState, Role, Seat, SeatId } from './domain';
import type { EventEnvelope, Visibility } from './events';
import { SELF_VISIBILITY_PREFIX } from './events';

/**
 * 事件可见性判定：**客户端与服务端共用同一份**实现。
 *
 * `src/shared/` 里只有两处运行时逻辑，这是其一（另一处是 `schemas.ts` 的 Zod 校验）。
 * 允许它存在是因为两边判定必须完全一致——各写一份就是「AI 不作弊」这个卖点的漏洞
 * （RFC-001 Q-001-2 / C-4 / C-13）。
 *
 * @param event  待判定的事件
 * @param observer 观察者席位
 * @param state  事件发生**之后**的状态快照（`diedSeq` 判定依赖它）
 */
export function isVisibleTo(event: EventEnvelope, observer: SeatId, state: GameState): boolean {
  const visibility = effectiveVisibility(event, state);

  if (visibility === 'public') return true;

  // 服务端专用：任何席位都不可见。
  if (visibility === 'server') return false;

  const self = state.seats.find((seat) => seat.seat === observer);
  if (self === undefined) {
    throw new Error(`观察者席位 ${observer} 不在本局座位表中`);
  }

  // `self:<n>` 也是**个人频道**：出局之后就不再看到新事件（RFC-005 §2.1 的表）。
  if (visibility.startsWith(SELF_VISIBILITY_PREFIX)) {
    const isSelf = visibility === `${SELF_VISIBILITY_PREFIX}${observer}`;
    return isSelf && (self.diedSeq === undefined || self.diedSeq > event.seq);
  }

  const requiredRole = roleForScopedVisibility(visibility);
  if (requiredRole === null) {
    // ARCH-11：未裁决的分支抛错，不默认放行也不默认拒绝。
    throw new Error(`未知的可见性取值：${String(visibility)}`);
  }

  if (self.role !== requiredRole) return false;

  // 狼队的「队伍频道」在成员出局后仍继续（RFC-005 的用户裁决）：只要身份是 wolf 就能看，
  // 不看死活。其余几种是**个人频道**，人死了就不会再有新信息，所以仍然按死亡时间收窄。
  if (visibility === 'wolves') return true;

  // 出局后不再看到新事件，但出局之前发生的仍然看得到。
  return self.diedSeq === undefined || self.diedSeq > event.seq;
}

/**
 * 降级可能在行动结算、转场后才追加。权限看原动作的阶段，不能用当前阶段，
 * 也不能仅凭旧记录的 public 标记将私密行动公开（RFC-007 §2.9）。
 * 分区与逐席可见性共用这一结果。原事件保留给审计和重放。
 */
export function effectiveVisibility(event: EventEnvelope, state: GameState): Visibility {
  const declared = event.visibleTo;
  if (event.type !== 'DEGRADED' || declared === 'server') return declared;
  const payload = event.payload;
  if (
    event.gameId !== state.gameId ||
    typeof payload !== 'object' ||
    payload === null ||
    !('seat' in payload) ||
    !('phase' in payload)
  ) {
    return 'server';
  }
  const actor = state.seats.find((seat) => seat.seat === payload.seat);
  if (actor === undefined) return 'server';
  const scope = actionVisibility(payload.phase, actor);
  if (scope === 'server' || declared === 'public' || declared === scope) return scope;
  if (scope === 'public') return declared;

  // 不同身份频道没有交集。个人频道与身份频道的交集最多只有这一席。
  const personal = scope.startsWith(SELF_VISIBILITY_PREFIX) ? scope : declared;
  const channel = personal === scope ? declared : scope;
  const owner = state.seats.find((seat) => personal === `${SELF_VISIBILITY_PREFIX}${seat.seat}`);
  return owner && owner.role === roleForScopedVisibility(channel) ? personal : 'server';
}

function actionVisibility(phase: unknown, actor: Seat): Visibility {
  switch (phase) {
    case 'NIGHT_WOLF_CHAT':
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF':
      return actor.role === 'wolf' ? 'wolves' : 'server';
    case 'NIGHT_SEER':
      return actor.role === 'seer' ? 'seer' : 'server';
    case 'NIGHT_WITCH':
      return actor.role === 'witch' ? 'witch' : 'server';
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF':
      // 投票动作本身是暗投，唱票由独立的公开事件负责。
      return `${SELF_VISIBILITY_PREFIX}${actor.seat}`;
    case 'DAY_HUNTER_SHOOT':
      return actor.role === 'hunter' ? 'public' : 'server';
    case 'DAY_SHERIFF_SIGNUP':
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_WITHDRAW':
    case 'DAY_SHERIFF_PK':
    case 'DAY_LAST_WORDS':
    case 'DAY_BADGE_TRANSFER':
    case 'DAY_SHERIFF_ORDER':
    case 'DAY_SPEECH':
    case 'DAY_SHERIFF_FINAL_SPEECH':
    case 'DAY_PK_SPEECH':
      return 'public';
    default:
      // 缺少阶段或无法证明公开的夜间行动只留在审计记录里。
      return 'server';
  }
}

function roleForScopedVisibility(visibility: Visibility): Role | null {
  switch (visibility) {
    case 'wolves':
      return 'wolf';
    case 'seer':
      return 'seer';
    case 'witch':
      return 'witch';
    case 'hunter':
      return 'hunter';
    default:
      return null;
  }
}
