import { hunterShotPendingOf } from '@engine/phases/last-words';
import type { GameState } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';

/**
 * 真相视图的数据（RFC-013 §2.3 / SEC-6）。
 *
 * **只对已出局的玩家开放**：活着的玩家请求必须被拒绝。前端不负责隐藏，服务端负责拒绝。
 *
 * 数据来自事件流（动作、死因）与状态（角色、存活）。它不写任何东西、也不缓存。
 */

export function canSeeTruth(state: GameState, playerSeat: number): boolean {
  const player = state.seats.find((seat) => seat.seat === playerSeat);
  if (player === undefined || player.alive) return false;

  if (state.phase === 'FINISHED') return true;

  // 警徽处置可能排在其他人的遗言、开枪之后。等真正移交或撕毁才开放。
  if (state.sheriffSeat === playerSeat) return false;
  if (
    player.role === 'hunter' &&
    (state.phase === 'NIGHT_HUNTER_SHOOT' || state.phase === 'DAY_HUNTER_SHOOT')
  )
    return false;

  // 多人遗言时，先说完的人仍可能要开枪。中毒时没有这项决定。
  if (state.phase === 'DAY_LAST_WORDS' && state.lastWords?.seats.includes(player.seat)) {
    if (!state.lastWords.spoken.includes(player.seat)) return false;
    if (player.role === 'hunter' && hunterShotPendingOf(state)) return false;
  }

  return true;
}

/**
 * 把动作事件归到「谁做的」。
 *
 * 这些事件的 payload **不带 `seat`**（它们的受众由 `visibleTo` 表达）：
 * - 狼刀：所有狼共同决定 → 记在每个狼头上；
 * - 查验：只有 seer 可见；
 * - 用药：只有 witch 可见；
 * - 开枪：`HUNTER_SHOOT` 自带 `seat`。
 */
function actionsBySeat(state: GameState, events: readonly EventEnvelope[]): Map<number, string[]> {
  const result = new Map<number, string[]>();
  const push = (seat: number, text: string): void => {
    const list = result.get(seat) ?? [];
    list.push(text);
    result.set(seat, list);
  };

  const wolves = state.seats.filter((seat) => seat.role === 'wolf').map((seat) => seat.seat);

  // 每个席位「出局事件」的 seq：之后再发生的动作与他无关（C-154）。
  const deathSeq = new Map<number, number>();
  for (const event of events) {
    if (event.type !== 'PLAYER_DIED') continue;
    const seat = (event.payload as { seat: number }).seat;
    if (!deathSeq.has(seat)) deathSeq.set(seat, event.seq);
  }
  const aliveAt = (seat: number, seq: number): boolean => {
    const died = deathSeq.get(seat);
    return died === undefined || seq < died;
  };
  const seer = state.seats.find((seat) => seat.role === 'seer')?.seat;
  const witch = state.seats.find((seat) => seat.role === 'witch')?.seat;

  // 警长是流动的：`SHERIFF_ORDER_CHOSEN` 自身不带 seat，要按当时在任的警长归属。
  let sheriff: number | null = null;

  for (const event of events) {
    const payload = event.payload as Record<string, unknown>;

    if (event.type === 'WOLF_KILL_CHOSEN') {
      for (const wolf of wolves) {
        if (aliveAt(wolf, event.seq)) push(wolf, `袭击了 ${String(payload['target'])} 号`);
      }
    }
    if (event.type === 'SEER_CHECKED' && seer !== undefined && aliveAt(seer, event.seq)) {
      const resultLabel = payload['result'] === 'wolf' ? ROLE_LABELS.wolf : '好人';
      push(seer, `查验了 ${String(payload['target'])} 号：${resultLabel}`);
    }
    if (event.type === 'WITCH_POTION_USED' && witch !== undefined && aliveAt(witch, event.seq)) {
      const potion = payload['potion'] === 'heal' ? '解药' : '毒药';
      push(witch, `使用${potion}（目标 ${String(payload['target'])} 号）`);
    }
    if (event.type === 'HUNTER_SHOOT' && typeof payload['seat'] === 'number') {
      push(
        payload['seat'] as number,
        payload['target'] === null ? '没有开枪' : `开枪带走 ${String(payload['target'])} 号`,
      );
    }

    /* ---- RFC-022：竞选 / 警徽 / 定序 ---- */
    if (event.type === 'SHERIFF_SIGNUP' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, payload['run'] === true ? '上警' : '不上警');
    }
    if (event.type === 'SHERIFF_SPEECH' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, `竞选发言：${String(payload['text'])}`);
    }
    if (event.type === 'SHERIFF_SPEECH_SKIPPED' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, '跳过竞选发言');
    }
    /* ---- RFC-024 · 遗言 ---- */
    if (event.type === 'LAST_WORDS' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, `遗言：${String(payload['text'])}`);
    }
    if (event.type === 'LAST_WORDS_SKIPPED' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, '放弃遗言');
    }
    if (event.type === 'SHERIFF_WITHDRAWN' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, payload['withdraw'] === true ? '退水' : '留在警上');
    }
    if (event.type === 'SHERIFF_VOTE_CAST' && typeof payload['seat'] === 'number') {
      push(
        payload['seat'] as number,
        payload['target'] === 'abstain'
          ? '警长投票弃权'
          : `警长票投给 ${String(payload['target'])} 号`,
      );
    }
    if (event.type === 'SHERIFF_ELECTED' && typeof payload['seat'] === 'number') {
      sheriff = payload['seat'] as number;
      push(sheriff, '当选警长');
    }
    if (event.type === 'BADGE_TRANSFERRED') {
      const { from, to } = payload as { from: number; to: number };
      push(from, `把警徽移交给 ${to} 号`);
      push(to, `接任警长（原警长 ${from} 号）`);
      sheriff = to;
    }
    if (event.type === 'BADGE_DESTROYED' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, '撕毁警徽');
      sheriff = null;
    }
    if (event.type === 'SHERIFF_ORDER_CHOSEN' && sheriff !== null) {
      push(
        sheriff,
        `选择发言顺序：从 ${String(payload['startSeat'])} 号开始（${
          payload['direction'] === 'clockwise' ? '顺时针' : '逆时针'
        }）`,
      );
    }
  }

  return result;
}

export function buildTruth(state: GameState, events: readonly EventEnvelope[]): TruthView {
  // 死亡发生在哪一天。
  //
  // **夜 N 属于第 N 天**：第一夜在第一个 `DAY_STARTED` 之前，所以不能只看
  // 「此前最后一个 DAY_STARTED」——那会把第一夜算成第 0 天（C-155）。
  let dayCount = 0;
  let inNight = false;
  const deaths: { seat: number; day: number; cause: string }[] = [];

  for (const event of events) {
    if (event.type === 'DAY_STARTED') {
      dayCount = (event.payload as { day: number }).day;
      inNight = false;
      continue;
    }
    if (event.type === 'PHASE_CHANGED') {
      const to = (event.payload as { to: string }).to;
      if (to.startsWith('NIGHT')) inNight = true;
      continue;
    }
    if (event.type !== 'PLAYER_DIED') continue;

    const payload = event.payload as { seat: number; cause: string };
    const day = inNight ? Math.max(dayCount, 0) + 1 : dayCount;
    deaths.push({ seat: payload.seat, day, cause: payload.cause });
  }

  const actions = actionsBySeat(state, events);

  // 哪些轮次是系统用合法默认值兜底的：只认事件流里的 DEGRADED，不猜测模型语气。
  // 天/夜按与该文件上方死亡记录相同的口径（第 N 夜属于第 N 天）。
  const degraded: { seat: number; day: number }[] = [];
  let degradedDay = 0;
  let degradedNight = false;
  for (const event of events) {
    if (event.type === 'DAY_STARTED') {
      degradedDay = (event.payload as { day: number }).day;
      degradedNight = false;
      continue;
    }
    if (event.type === 'PHASE_CHANGED') {
      const to = (event.payload as { to: string }).to;
      if (to.startsWith('NIGHT')) degradedNight = true;
      continue;
    }
    if (event.type === 'DEGRADED') {
      degraded.push({
        seat: (event.payload as { seat: number }).seat,
        day: degradedNight ? Math.max(degradedDay, 0) + 1 : Math.max(degradedDay, 1),
      });
    }
  }

  // 每一夜的狼队票型（复盘/真相里展示「他们当时怎么定的刀」）。
  let voteDay = 0;
  const wolfVotes: { day: number; votes: { seat: number; target: number }[]; tied?: number[] }[] =
    [];
  for (const event of events) {
    if (event.type === 'DAY_STARTED') {
      voteDay = (event.payload as { day: number }).day;
      continue;
    }
    if (event.type !== 'WOLF_VOTE_REVEALED') continue;
    const payload = event.payload as {
      votes: { seat: number; target: number }[];
      tied?: number[];
    };
    wolfVotes.push({
      day: Math.max(voteDay, 1),
      votes: payload.votes,
      ...(payload.tied === undefined ? {} : { tied: payload.tied }),
    });
  }

  // 警长竞选的真相摘要（RFC-022 AC-15）：每一轮票、每次定序、每次移交都不丢。
  let sheriffDay = 0;
  let elected: number | null = null;
  let badge: 'none' | 'held' | 'destroyed' = 'none';
  const sheriffVotes: {
    round: 'initial' | 'runoff';
    votes: { seat: number; target: number | 'abstain' }[];
    tied?: number[];
  }[] = [];
  const sheriffOrders: {
    day: number;
    startSeat: number;
    direction: 'clockwise' | 'counterclockwise';
  }[] = [];
  const transfers: { from: number; to: number }[] = [];
  for (const event of events) {
    if (event.type === 'DAY_STARTED') {
      sheriffDay = (event.payload as { day: number }).day;
      continue;
    }
    const payload = event.payload as Record<string, unknown>;
    if (event.type === 'SHERIFF_ELECTED' && typeof payload['seat'] === 'number') {
      elected = payload['seat'] as number;
      badge = 'held';
      continue;
    }
    if (event.type === 'BADGE_TRANSFERRED') {
      const { from, to } = payload as { from: number; to: number };
      transfers.push({ from, to });
      elected = to;
      badge = 'held';
      continue;
    }
    if (event.type === 'BADGE_DESTROYED') {
      badge = 'destroyed';
      elected = null;
      continue;
    }
    if (event.type === 'SHERIFF_VOTE_REVEALED') {
      sheriffVotes.push({
        round: payload['round'] as 'initial' | 'runoff',
        votes: payload['votes'] as { seat: number; target: number | 'abstain' }[],
        ...(payload['tied'] === undefined ? {} : { tied: payload['tied'] as number[] }),
      });
      continue;
    }
    if (event.type === 'SHERIFF_ORDER_CHOSEN') {
      sheriffOrders.push({
        day: Math.max(sheriffDay, 1),
        startSeat: payload['startSeat'] as number,
        direction: payload['direction'] as 'clockwise' | 'counterclockwise',
      });
    }
  }

  return {
    wolfVotes,
    sheriff: {
      elected,
      badge,
      votes: sheriffVotes,
      orders: sheriffOrders,
      transfers,
    },
    seats: state.seats.map((seat) => ({
      seat: seat.seat,
      role: seat.role,
      roleLabel: ROLE_LABELS[seat.role] ?? seat.role,
      alive: seat.alive,
      actions: actions.get(seat.seat) ?? [],
    })),
    deaths,
    degraded,
  };
}
