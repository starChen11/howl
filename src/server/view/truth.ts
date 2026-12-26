import { hunterShotPendingOf } from '@engine/phases/last-words';
import type { GameState } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope } from '@shared/events';
import { ROLE_LABELS } from '@shared/terms';
import type { TruthView } from '@shared/truth';

import { resolveSpeechSources } from '../project/speech-source';
import { actionFallbackDays, type ActionJournal } from '../replay/action-moment';
import { replayCalendar } from '../replay/calendar';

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
      const source = payload['speechSource'];
      if (source === undefined || source === 'speaker') {
        push(payload['seat'] as number, `竞选发言：${String(payload['text'])}`);
      }
    }
    if (event.type === 'SHERIFF_SPEECH_SKIPPED' && typeof payload['seat'] === 'number') {
      push(payload['seat'] as number, '跳过竞选发言');
    }
    /* ---- RFC-024 · 遗言 ---- */
    if (event.type === 'LAST_WORDS' && typeof payload['seat'] === 'number') {
      const source = payload['speechSource'];
      if (source === undefined || source === 'speaker') {
        push(payload['seat'] as number, `遗言：${String(payload['text'])}`);
      }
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

export function buildTruth(
  state: GameState,
  events: readonly EventEnvelope[],
  journal?: ActionJournal,
): TruthView {
  // 死亡、补位、狼票与警长定序统一按真实引擎换日口径归档（replayCalendar，RFC-013 C-447）。
  // 复用共享来源解析（resolveSpeechSources），不修改原事件流，按已核实原序号归属补位日次与署名。
  const resolved = resolveSpeechSources(events);
  const calendar = replayCalendar();
  const dated = resolved.map((event) => ({ event, ...calendar(event) }));
  const actionDays = actionFallbackDays(state.gameId, dated, journal);
  const speechDays = new Map<number, number>();
  for (const { event, day } of dated) {
    if (isSpeechEvent(event)) speechDays.set(event.seq, day);
  }

  const deaths: TruthView['deaths'] = [];
  const degraded: NonNullable<TruthView['degraded']> = [];
  const speechRecords: NonNullable<TruthView['speechRecords']> = [];
  const wolfVotes: TruthView['wolfVotes'] = [];

  // 警长竞选的真相摘要（RFC-022 AC-15）：每一轮票、每次定序、每次移交都不丢。
  let elected: number | null = null;
  let badge: 'none' | 'held' | 'destroyed' = 'none';
  const sheriffVotes: NonNullable<TruthView['sheriff']>['votes'] = [];
  const sheriffOrders: NonNullable<TruthView['sheriff']>['orders'] = [];
  const transfers: NonNullable<TruthView['sheriff']>['transfers'] = [];

  for (const { event, day, phase } of dated) {
    const payload = event.payload as Record<string, unknown>;

    if (event.type === 'PLAYER_DIED') {
      const died = event.payload as { seat: number; cause: string };
      deaths.push({
        seat: died.seat,
        day,
        cause: died.cause,
        ...(died.cause === 'shoot' && phase === 'NIGHT_HUNTER_SHOOT' ? { night: true } : {}),
      });
      continue;
    }

    if (
      (event.type === 'SHERIFF_SPEECH' || event.type === 'LAST_WORDS') &&
      typeof payload['seat'] === 'number' &&
      typeof payload['text'] === 'string' &&
      (payload['speechSource'] === 'system' || payload['speechSource'] === 'uncertain')
    ) {
      speechRecords.push({
        seq: event.seq,
        seat: payload['seat'],
        day,
        kind: event.type === 'SHERIFF_SPEECH' ? 'sheriff-speech' : 'last-words',
        source: payload['speechSource'],
        text: payload['text'],
      });
      continue;
    }

    // 哪些轮次是系统用合法默认值兜底的：只认事件流里的 DEGRADED，不猜测模型语气。
    // 已核实原序号的公开发言补位（含放逐遗言转夜后写入的 DEGRADED）按原发言日次归档。
    if (event.type === 'DEGRADED') {
      const speechSeq = payload['speechSeq'];
      const originDay =
        typeof speechSeq === 'number'
          ? (speechDays.get(speechSeq) ?? day)
          : (actionDays[event.seq] ?? day);
      degraded.push({ seat: (event.payload as { seat: number }).seat, day: originDay });
      continue;
    }

    // 每一夜的狼队票型（复盘/真相里展示「他们当时怎么定的刀」）。
    if (event.type === 'WOLF_VOTE_REVEALED') {
      const revealed = event.payload as {
        votes: { seat: number; target: number | 'abstain' }[];
        tied?: number[];
      };
      wolfVotes.push({
        day,
        votes: revealed.votes.map(({ seat, target }) => ({ seat, target })),
        ...(revealed.tied === undefined ? {} : { tied: [...revealed.tied] }),
      });
      continue;
    }

    if (event.type === 'SHERIFF_ELECTED' && typeof payload['seat'] === 'number') {
      elected = payload['seat'];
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
      const votes = payload['votes'] as { seat: number; target: number | 'abstain' }[];
      const tied = payload['tied'] as number[] | undefined;
      sheriffVotes.push({
        round: payload['round'] as 'initial' | 'runoff',
        votes: votes.map(({ seat, target }) => ({ seat, target })),
        ...(tied === undefined ? {} : { tied: [...tied] }),
      });
      continue;
    }
    if (event.type === 'SHERIFF_ORDER_CHOSEN') {
      sheriffOrders.push({
        day,
        startSeat: payload['startSeat'] as number,
        direction: payload['direction'] as 'clockwise' | 'counterclockwise',
      });
    }
  }

  const actions = actionsBySeat(state, resolved);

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
    ...(speechRecords.length === 0 ? {} : { speechRecords }),
  };
}
