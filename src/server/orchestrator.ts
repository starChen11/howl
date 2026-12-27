import type { Action } from '@shared/actions';
import type { InputChannel, OutputChannel } from '@shared/channels';
import type { GameState, SpeechDirection } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope, type SpeechPayload } from '@shared/events';
import type { PendingDecision, ProjectedContext } from '@shared/project';
import { effectiveVisibility, isVisibleTo } from '@shared/visibility';

import { sheriffOrderOptions } from '@engine/phases/sheriff';
import { WOLF_CHAT_LIMIT } from '@engine/phases/wolf-chat';

import type { DecisionWindow } from './ai/decision-window';
import { finalFailureReason, type FailureReason } from './ai/failure-reason';
import type { DecisionDelivery, WolfReply } from './ai/decision-delivery';
import {
  decideInWindow,
  openDecisionWindow,
  phaseDeadlineAt,
  phaseStartedAt,
} from './ai/orchestrator-deadline';
import { restoreWolfChat } from './ai/wolf-chat-progress';

import { loadPhaseTimers, timeoutForPhase, type PhaseTimers } from './config/phase-timers';
import { degradeSentence, type DegradationState } from './llm/degrade';
import {
  decisionVisibility,
  degradationStateFor,
  isOutcomeVisible,
  type DecisionOutcomeEntry,
  type DecisionOutcomeFlag,
} from './ai/decision-outcome';
import type { WolfChatContext } from './llm/client';
import { project } from './project';
import { turnKey } from './channels/turn';
import type { GameRecord, GameRegistry, SessionRecord } from './store/game-registry';

/**
 * 编排层（RFC-011 §2.3 / §3）。
 *
 * 职责只有一条：**推进引擎**。它按投影里的 `pending` 决定该问谁：
 * - 玩家席位 → `InputChannel`（服务端挂起的 Promise）；
 * - AI 席位 → 注入的决策函数；
 * - 说完/投完 → `OutputChannel` 推增量。
 *
 * 引擎不知道通道的存在（ARCH-1）：编排层把输入翻译成 action，再交给 `submit`。
 */

export interface AgentDecision {
  action: Action | undefined;
  /** 想说的话（speak 类动作时由编排层写进 action）。 */
  speech?: string;
  /** 这一轮的推理；落成 `AI_THOUGHT` 事件供复盘展示（RFC-014）。 */
  thought?: { reason: string; claim?: unknown } | undefined;
  degraded?: boolean;
  failureReason?: FailureReason;
  /** 仅用于编排层：本轮的决策等待已到截止点，action 是随后的合法默认值。 */
  timedOut?: boolean;
  /** 本次模型选择有效的绝对截止点（取模型预算与阶段截止的更早者）。 */
  deadlineAt?: number;
  /** 仅当该席决策自身实测耗尽截止预算时记录的实际到期时刻，不涵盖提前返回的 408。 */
  budgetExpiredAt?: number;
  /** 仅用于服务端结果账本：动作映射被拒过。 */
  mappingRejected?: boolean;
  /** 仅用于服务端结果账本：外层取消使本轮没有生效动作。 */
  cancelled?: boolean;
}

export interface OrchestratorDeps {
  registry: GameRegistry;
  session: SessionRecord;
  /** 要推进的对局；省略时取会话里最后一个（旧行为）。 */
  gameId?: string;
  input: InputChannel;
  output: OutputChannel;
  /** AI 的决策来源；测试注入脚本。`phase` 是引擎真实相位（投影把夜间折叠了）。 */
  decide: (input: {
    seat: number;
    ctx: ProjectedContext;
    phase: string;
    feedback?: string;
    instruction?: string;
    onSpeechDelta?: (text: string) => void;
    onSpeechRetry?: () => void;
    onMappingRejected?: () => void;
    /** 本轮决策的取消信号：deadline 到点或本轮已结算后必须 abort。 */
    signal?: AbortSignal;
    /** 决策前的版本与绝对时限。引擎拒绝后换动作也沿用第一次的值。 */
    decisionWindow?: DecisionWindow;
    delivery?: () => DecisionDelivery;
    wolfChat?: WolfChatContext;
    engineRetry?: boolean;
  }) => Promise<AgentDecision>;
  /** 提前结束（测试用）。 */
  maxSteps?: number;
  /** 各阶段最长等待时间；不传时从环境变量读取（默认已翻倍）。 */
  phaseTimers?: PhaseTimers;
  /** NFR-1 的单轮硬超时（含重试的总预算）。生产默认 30 秒；测试可注入更短值。 */
  hardTimeoutMs?: number;
  /** 狼队讨论时长（毫秒，RUL-14）。默认 100 秒。 */
  wolfChatMs?: number;
  /** AI 脚本队友多久后自动准备（毫秒）。生产 5 秒；测试默认 0。 */
  wolfReadyMs?: number;
  /** 狼队投票时长（毫秒）。超时按弃权处理。默认 10 秒。 */
  wolfVoteMs?: number;
  /** AI 狼如何准备：脚本固定延迟自动准备；真实模型自己输出 ready。 */
  wolfAiReady?: 'auto' | 'model';
  /** AI 狼在夜间投票时每条票之间的间隔（毫秒），让待投票的狼看到实时票型。 */
  wolfVoteDelayMs?: number;
  now?: () => number;
  /** 真人回合前等待浏览器语音播报（RFC-025）；不传则不等。 */
  voiceGate?: import('./channels/voice').VoiceGate;
  /** 语音与阻塞弹窗都结束后才允许开始真人计时（RUL-23）；不传表示没有客户端门闸。 */
  turnGate?: import('./channels/turn').TurnGate;
}

export interface OrchestratorResult {
  record: GameRecord;
  steps: number;
  /** 玩家超时/弃权的轮次（AC-7 的复盘依据）。 */
  skipped: number;
}

/**
 * 编排层需要读取的对局状态切片（结构化，测试可以只造需要的字段）。
 *
 * 刻意不直接用 `GameState`：`nextActor` / `seatToSpeak` 是纯派生查询，单元测试经常
 * 只造三五个字段；绑死完整状态会逼测试伪造整局。
 */
export interface ActorState {
  phase: string;
  day?: number;
  seats: { seat: number; alive: boolean; role: string }[];
  wolfChat?: { seat: number }[];
  wolfVotes?: { seat: number; confirmed?: boolean }[];
  wolfRunoff?: number[];
  votes?: { seat: number }[];
  runoff?: number[];
  speech?: { startSeat: number; spoken: number[] };
  speechDirection?: SpeechDirection;
  /* ---- RFC-022 警长/警徽（都是引擎折叠出来的公开派生字段） ---- */
  sheriffSeat?: number | null;
  sheriffSignups?: { seat: number; run: boolean }[];
  sheriffCandidates?: number[];
  sheriffWithdrawals?: { seat: number; withdraw: boolean }[];
  sheriffVoters?: number[];
  sheriffVotes?: { seat: number; target: number | 'abstain' }[];
  sheriffSpeech?: { spoken: number[] };
  sheriffRunoff?: number[];
  sheriffFinalSpeechDone?: boolean;
  sheriffOrder?: { startSeat: number; direction: SpeechDirection };
  /* ---- RFC-024 遗言 ---- */
  lastWords?: { seats: number[]; spoken: number[] };
}

/** 按座位升序排列（警长相关集合在状态里不一定有序）。 */
function bySeat(a: number, b: number): number {
  return a - b;
}

/**
 * 非发言阶段「该谁行动」。
 *
 * 夜间按角色依次行动；白天投票按存活顺序找第一个还没投的人；
 * RFC-022 的竞选 / 警徽相位按各自的 cursor 找人。
 * 找不到就返回 `undefined`（编排层据此停下，而不是瞎猜一个席位）。
 */
export function nextActor(state: ActorState): number | undefined {
  const alive = state.seats.filter((seat) => seat.alive);

  switch (state.phase) {
    case 'NIGHT_WOLF_CHAT': {
      const spoken = new Set((state.wolfChat ?? []).map((entry) => entry.seat));
      return alive.find((seat) => seat.role === 'wolf' && !spoken.has(seat.seat))?.seat;
    }
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF': {
      // 投票：还没投的狼依次表态。**先手每夜轮换**，否则 1 号狼永远第一个投，
      // 其他狼没有「跟票」的体验（用户反馈）。
      const voted = new Set(
        (state.wolfVotes ?? []).filter((vote) => vote.confirmed !== false).map((vote) => vote.seat),
      );
      const wolves = alive.filter((seat) => seat.role === 'wolf');
      if (wolves.length === 0) return undefined;
      const start = Math.max(0, state.day ?? 0) % wolves.length;
      const ordered = [...wolves.slice(start), ...wolves.slice(0, start)];
      return ordered.find((seat) => !voted.has(seat.seat))?.seat;
    }
    case 'NIGHT_SEER':
      return alive.find((seat) => seat.role === 'seer')?.seat;
    case 'NIGHT_WITCH':
      return alive.find((seat) => seat.role === 'witch')?.seat;
    case 'NIGHT_HUNTER_SHOOT':
    case 'DAY_HUNTER_SHOOT':
      return state.seats.find((seat) => seat.role === 'hunter')?.seat;
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF': {
      const voted = new Set((state.votes ?? []).map((vote) => vote.seat));
      return alive.find((seat) => !voted.has(seat.seat))?.seat;
    }

    /* ---- RFC-022：竞选 ---- */

    case 'DAY_SHERIFF_SIGNUP': {
      const signed = new Set((state.sheriffSignups ?? []).map((entry) => entry.seat));
      return alive.find((seat) => !signed.has(seat.seat))?.seat;
    }
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_PK': {
      const eligible =
        state.phase === 'DAY_SHERIFF_PK'
          ? (state.sheriffRunoff ?? [])
          : (state.sheriffCandidates ?? []);
      const spoken = new Set(state.sheriffSpeech?.spoken ?? []);
      return [...eligible].sort(bySeat).find((seat) => !spoken.has(seat));
    }
    case 'DAY_SHERIFF_WITHDRAW': {
      const decided = new Set((state.sheriffWithdrawals ?? []).map((entry) => entry.seat));
      return [...(state.sheriffCandidates ?? [])].sort(bySeat).find((seat) => !decided.has(seat));
    }
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF': {
      const cast = new Set((state.sheriffVotes ?? []).map((vote) => vote.seat));
      return [...(state.sheriffVoters ?? [])].sort(bySeat).find((seat) => !cast.has(seat));
    }

    /* ---- RFC-022：警徽与警长权力 ---- */

    case 'DAY_BADGE_TRANSFER': {
      // 只有「已经死亡的警长」能移交/撕徽；活着的人不该拿到这个决策。
      const sheriff = state.sheriffSeat ?? null;
      if (sheriff === null) return undefined;
      return state.seats.some((seat) => seat.seat === sheriff && !seat.alive) ? sheriff : undefined;
    }
    case 'DAY_SHERIFF_ORDER':
    case 'DAY_SHERIFF_FINAL_SPEECH': {
      const sheriff = state.sheriffSeat ?? null;
      if (sheriff === null) return undefined;
      if (!state.seats.some((seat) => seat.seat === sheriff && seat.alive)) return undefined;
      if (state.phase === 'DAY_SHERIFF_FINAL_SPEECH' && state.sheriffFinalSpeechDone === true) {
        return undefined;
      }
      return sheriff;
    }

    default:
      return undefined;
  }
}

/**
 * 相位 → 投影的 `pending`。
 *
 * 投影要靠它算 `legalTargets`；不传的话 `legalTargets` 是空的，AI 会以为无路可走。
 */
export function pendingForPhase(phase: string): PendingDecision | null {
  switch (phase) {
    case 'NIGHT_WOLF_CHAT':
      return 'chat';
    case 'NIGHT_WOLVES':
      return 'wolf-vote';
    case 'NIGHT_WOLF_RUNOFF':
      return 'wolf-runoff';
    case 'NIGHT_SEER':
      return 'check';
    case 'NIGHT_WITCH':
      return 'witch';
    case 'DAY_SPEECH':
    case 'DAY_PK_SPEECH':
      return 'speak';
    case 'DAY_LAST_WORDS':
      return 'last-words';
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
      return 'vote';
    case 'NIGHT_HUNTER_SHOOT':
    case 'DAY_HUNTER_SHOOT':
      return 'shoot';

    /* ---- RFC-022 ---- */
    case 'DAY_SHERIFF_SIGNUP':
      return 'sheriff-signup';
    case 'DAY_SHERIFF_SPEECH':
      return 'sheriff-speech';
    case 'DAY_SHERIFF_WITHDRAW':
      return 'sheriff-withdraw';
    case 'DAY_SHERIFF_VOTE':
      return 'sheriff-vote';
    case 'DAY_SHERIFF_PK':
      return 'sheriff-pk';
    case 'DAY_SHERIFF_RUNOFF':
      return 'sheriff-runoff';
    case 'DAY_BADGE_TRANSFER':
      return 'badge-transfer';
    case 'DAY_SHERIFF_ORDER':
      return 'sheriff-order';
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return 'sheriff-final-speech';

    default:
      return null;
  }
}

/** 需要「说一句话」的相位。AI 的流式输出与降级都按这一集合判断。 */
const SPEECH_PHASES: ReadonlySet<string> = new Set<string>([
  'DAY_SPEECH',
  'DAY_LAST_WORDS',
  'DAY_PK_SPEECH',
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_FINAL_SPEECH',
]);

/** 该相位是否靠「发言」推进（含竞选发言与警长归票发言）。 */
export function isSpeechPhase(phase: string): boolean {
  return SPEECH_PHASES.has(phase);
}

/** 发言相位里 AI 失败 / 超时后的短句（PRD FR-21 / FEATURES F19 AC-2）。 */
function degradedSpeechAction(seat: number, sentenceIndex: number): Action {
  return {
    type: 'SPEECH',
    ts: Date.now(),
    seat: seat as never,
    text: degradeSentence(sentenceIndex),
  };
}

/**
 * 玩家亲自行动的相位（RFC-012 AC-11 / RFC-022 §5）。
 *
 * 发言、各种投票、竞选表态、警徽移交与发言顺序都要等玩家；
 * 夜间动作仍由注入的 `decide` 代劳（目标选择属 RFC-013）。
 */
export function isPlayerPhase(phase: string): boolean {
  return (
    phase === 'DAY_SPEECH' ||
    phase === 'DAY_PK_SPEECH' ||
    phase === 'DAY_LAST_WORDS' ||
    phase === 'DAY_VOTE' ||
    phase === 'DAY_VOTE_RUNOFF' ||
    // 夜间行动也属于玩家：狼要讨论与刀人、神职要查验与用药。
    // 之前这些全由 `decide` 代劳，玩家当狼时会「一觉醒来天亮了」。
    phase === 'NIGHT_WOLF_CHAT' ||
    phase === 'NIGHT_WOLVES' ||
    phase === 'NIGHT_WOLF_RUNOFF' ||
    phase === 'NIGHT_SEER' ||
    phase === 'NIGHT_WITCH' ||
    // 出局后的开枪决定仍然属于玩家——哪怕他已经死了。
    phase === 'NIGHT_HUNTER_SHOOT' ||
    phase === 'DAY_HUNTER_SHOOT' ||
    // RFC-022：竞选、警徽、定序、归票。
    phase === 'DAY_SHERIFF_SIGNUP' ||
    phase === 'DAY_SHERIFF_SPEECH' ||
    phase === 'DAY_SHERIFF_WITHDRAW' ||
    phase === 'DAY_SHERIFF_VOTE' ||
    phase === 'DAY_SHERIFF_PK' ||
    phase === 'DAY_SHERIFF_RUNOFF' ||
    phase === 'DAY_BADGE_TRANSFER' ||
    phase === 'DAY_SHERIFF_ORDER' ||
    phase === 'DAY_SHERIFF_FINAL_SPEECH'
  );
}

/** 从状态推出「现在该谁说话」；不是发言阶段返回 `undefined`。 */
export function seatToSpeak(state: ActorState): number | undefined {
  // RFC-024：遗言顺序独立于普通白天发言；发言人可能已经出局，所以不能过滤 alive。
  if (state.phase === 'DAY_LAST_WORDS') {
    const lastWords = state.lastWords;
    if (lastWords === undefined) return undefined;
    const spoken = new Set(lastWords.spoken);
    return [...lastWords.seats].sort(bySeat).find((seat) => !spoken.has(seat));
  }
  // 竞选发言 / PK 发言 / 警长归票各有自己的 cursor，不复用白天的 `speech`（RFC-022 §13.2）。
  if (state.phase === 'DAY_SHERIFF_SPEECH' || state.phase === 'DAY_SHERIFF_PK') {
    const eligible =
      state.phase === 'DAY_SHERIFF_PK'
        ? (state.sheriffRunoff ?? [])
        : (state.sheriffCandidates ?? []);
    const spoken = new Set(state.sheriffSpeech?.spoken ?? []);
    return [...eligible].sort(bySeat).find((seat) => !spoken.has(seat));
  }
  if (state.phase === 'DAY_SHERIFF_FINAL_SPEECH') {
    const sheriff = state.sheriffSeat ?? null;
    if (sheriff === null || state.sheriffFinalSpeechDone === true) return undefined;
    return state.seats.some((seat) => seat.seat === sheriff && seat.alive) ? sheriff : undefined;
  }

  if (
    (state.phase !== 'DAY_SPEECH' && state.phase !== 'DAY_PK_SPEECH') ||
    state.speech === undefined
  ) {
    return undefined;
  }

  const alive = state.seats
    .filter((seat) => seat.alive)
    .filter((seat) => state.phase !== 'DAY_PK_SPEECH' || (state.runoff ?? []).includes(seat.seat))
    .map((seat) => seat.seat);
  const spoken = new Set(state.speech.spoken);
  // 从起点开始按存活顺序找第一个还没说的人（发言顺序由引擎的 startSeat 决定）。
  const pivot = alive.indexOf(state.speech.startSeat);
  const rotated = pivot === -1 ? alive : [...alive.slice(pivot), ...alive.slice(0, pivot)];
  // 警长可以选逆时针（RFC-022 §3.2）；顺序必须与引擎 `speechOrder` 完全一致，
  // 否则编排层会把「当前该 4 号」错算成 7 号，提交后被引擎拒绝。
  if (state.phase === 'DAY_SPEECH' && state.speechDirection === 'counterclockwise') {
    const first = rotated[0];
    return first === undefined
      ? undefined
      : [first, ...rotated.slice(1).reverse()].find((seat) => !spoken.has(seat));
  }
  return rotated.find((seat) => !spoken.has(seat));
}

/**
 * 新相位的「合法默认动作」（RFC-022 §13.5）。
 *
 * AI 没给出动作、或玩家超时/跳过时用它收尾，避免整局停在某个新相位上。
 * 返回 `undefined` 表示这个相位没有默认动作（编排层按旧逻辑停下）。
 */
export function defaultActionFor(
  state: ActorState,
  seat: number,
  ts = Date.now(),
): Action | undefined {
  switch (state.phase) {
    case 'NIGHT_HUNTER_SHOOT':
    case 'DAY_HUNTER_SHOOT':
      return { type: 'HUNTER_SHOOT', ts, seat: seat as never };
    case 'DAY_SHERIFF_SIGNUP':
      return { type: 'SHERIFF_SIGNUP', ts, seat: seat as never, run: false };
    case 'DAY_SHERIFF_SPEECH':
    case 'DAY_SHERIFF_PK':
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return { type: 'SPEECH_SKIP', ts, seat: seat as never };
    case 'DAY_LAST_WORDS':
      return { type: 'SPEECH_SKIP', ts, seat: seat as never };
    case 'DAY_SHERIFF_WITHDRAW':
      return { type: 'SHERIFF_WITHDRAW', ts, seat: seat as never, withdraw: false };
    case 'DAY_SHERIFF_VOTE':
      return { type: 'SHERIFF_VOTE', ts, seat: seat as never, target: 'abstain' };
    case 'DAY_SHERIFF_RUNOFF': {
      const tied = [...(state.sheriffRunoff ?? [])].sort(bySeat);
      const first = tied[0];
      return first === undefined
        ? undefined
        : { type: 'SHERIFF_VOTE', ts, seat: seat as never, target: first as never };
    }
    case 'DAY_BADGE_TRANSFER':
      return { type: 'BADGE_TRANSFER', ts, seat: seat as never, target: 'tear' };
    case 'DAY_SHERIFF_ORDER': {
      // 没有可选顺序时由调用方停下，不猜一个非法起点。
      const option = sheriffOrderOptions(state as unknown as GameState)[0];
      return option === undefined
        ? undefined
        : {
            type: 'SHERIFF_ORDER',
            ts,
            seat: seat as never,
            startSeat: option.startSeat as never,
            direction: option.direction,
          };
    }
    default:
      return undefined;
  }
}

/**
 * 真正到点时所需的合法默认动作。
 *
 * 和 `defaultActionFor` 分开：后者覆盖 RFC-022 的交互相位，也在「AI 正常返回但没有动作」
 * 时使用。这里只在本轮决策已经越过截止点（`timedOut`）时调用，覆盖还需要到点收尾的旧相位。
 */
export function timeoutActionFor(
  state: ActorState,
  seat: number,
  ts = Date.now(),
): Action | undefined {
  const existing = defaultActionFor(state, seat, ts);
  if (existing !== undefined) return existing;

  switch (state.phase) {
    case 'DAY_SPEECH':
    case 'DAY_PK_SPEECH':
      return { type: 'SPEECH_SKIP', ts, seat: seat as never };
    case 'DAY_VOTE':
      return { type: 'VOTE', ts, seat: seat as never, target: 'abstain' };
    case 'DAY_VOTE_RUNOFF': {
      const tied = [...(state.runoff ?? [])].sort(bySeat);
      const first = tied[0];
      return first === undefined
        ? undefined
        : { type: 'VOTE', ts, seat: seat as never, target: first as never };
    }
    case 'NIGHT_SEER': {
      const target = state.seats.find((candidate) => candidate.alive && candidate.seat !== seat);
      return target === undefined
        ? undefined
        : { type: 'SEER_CHECK', ts, seat: seat as never, target: target.seat as never };
    }
    case 'NIGHT_WITCH':
      return { type: 'WITCH_ACT', ts, seat: seat as never, potion: 'none' };
    case 'NIGHT_WOLVES':
      return { type: 'WOLF_VOTE', ts, seat: seat as never, target: 'abstain', confirmed: true };
    case 'NIGHT_WOLF_RUNOFF': {
      const tied = [...(state.wolfRunoff ?? [])].sort(bySeat);
      const first = tied[0];
      return first === undefined
        ? undefined
        : { type: 'WOLF_VOTE', ts, seat: seat as never, target: first as never, confirmed: true };
    }
    default:
      return undefined;
  }
}

/**
 * 重读之后还要不要提交（B-R8-1）。
 *
 * **相位也要没变**：最后一位说完后相位会切到 `DAY_VOTE`，而投票的第一个行动者
 * 可能还是同一席位——只看「谁该行动」会重复提交一次。
 */
export function isStillTheirTurn(
  previousPhase: string,
  latest: Parameters<typeof seatToSpeak>[0] & Parameters<typeof nextActor>[0],
  seat: number,
): boolean {
  if (latest.phase !== previousPhase) return false;
  return (seatToSpeak(latest) ?? nextActor(latest)) === seat;
}

const BATCH_VOTE_PHASES = new Set([
  'DAY_VOTE',
  'DAY_VOTE_RUNOFF',
  'DAY_SHERIFF_VOTE',
  'DAY_SHERIFF_RUNOFF',
  // 狼队投票也一次并发；提交仍按引擎顺序，玩家仍可中途改票/确认。
  'NIGHT_WOLVES',
  'NIGHT_WOLF_RUNOFF',
  // 上警表态/退水在现实中也是同时举手，不是轮流等一个人说完。
  'DAY_SHERIFF_SIGNUP',
  'DAY_SHERIFF_WITHDRAW',
]);

/** 同阶段一起投票的 AI 席位：放逐/警长投票是暗投；狼票虽然是公开的，但也是一起表态。 */
function batchVotersOf(state: GameState, playerSeat: number): number[] {
  if (state.phase === 'DAY_SHERIFF_SIGNUP') {
    return state.seats
      .filter((seat) => seat.alive && seat.seat !== playerSeat)
      .map((seat) => seat.seat);
  }
  if (state.phase === 'DAY_SHERIFF_WITHDRAW') {
    return [...(state.sheriffCandidates ?? [])].filter((seat) => seat !== playerSeat);
  }
  if (state.phase === 'NIGHT_WOLVES' || state.phase === 'NIGHT_WOLF_RUNOFF') {
    return state.seats
      .filter((seat) => seat.alive && seat.role === 'wolf' && seat.seat !== playerSeat)
      .map((seat) => seat.seat);
  }
  if (state.phase === 'DAY_SHERIFF_VOTE' || state.phase === 'DAY_SHERIFF_RUNOFF') {
    return (state.sheriffVoters ?? []).filter(
      (seat) =>
        seat !== playerSeat && state.seats.some((entry) => entry.seat === seat && entry.alive),
    );
  }
  return state.seats
    .filter((seat) => seat.alive && seat.seat !== playerSeat)
    .map((seat) => seat.seat);
}

/** 恢复或并发提交后，同一席位已经锁定的表态不应再请求、也不能再次提交。 */
function submittedInBatch(state: GameState, seat: number): boolean {
  switch (state.phase) {
    case 'DAY_SHERIFF_SIGNUP':
      return (state.sheriffSignups ?? []).some((entry) => entry.seat === seat);
    case 'DAY_SHERIFF_WITHDRAW':
      return (state.sheriffWithdrawals ?? []).some((entry) => entry.seat === seat);
    case 'DAY_SHERIFF_VOTE':
    case 'DAY_SHERIFF_RUNOFF':
      return (state.sheriffVotes ?? []).some((vote) => vote.seat === seat);
    case 'DAY_VOTE':
    case 'DAY_VOTE_RUNOFF':
      return (state.votes ?? []).some((vote) => vote.seat === seat);
    case 'NIGHT_WOLVES':
    case 'NIGHT_WOLF_RUNOFF':
      return (state.wolfVotes ?? []).some((vote) => vote.seat === seat && vote.confirmed !== false);
    default:
      return false;
  }
}

interface PrefetchedDecision {
  decision: AgentDecision;
  window: DecisionWindow;
  /** 同批另有席位真实超时拖住 Promise.all 时，保留已按时答复的快席（C-448 / C-465）。 */
  preservedOnTime?: boolean;
}

async function prefetchVotes(
  deps: OrchestratorDeps,
  record: GameRecord,
  state: GameState,
): Promise<Record<number, PrefetchedDecision>> {
  const phaseEnd = phaseDeadlineAt(deps, record, state.phase);
  const seats = batchVotersOf(state, record.playerSeat).filter(
    (seat) => !submittedInBatch(state, seat),
  );
  const batchWindow = openDecisionWindow(deps, state.seq, phaseEnd);
  const pairs = await Promise.all(
    seats.map(async (seat) => {
      const window = batchWindow;
      let decision: AgentDecision;
      try {
        decision = await decideInWindow(
          deps,
          window,
          {
            seat,
            ctx: project({
              state,
              events: record.events,
              observer: seat as never,
              pending: pendingForPhase(state.phase),
            }),
            phase: state.phase,
          },
          record,
        );
      } catch {
        decision = { action: undefined, degraded: true };
      }
      return [seat, { decision, window }] as const;
    }),
  );
  const maxBudgetExpiredAt = pairs.reduce(
    (max, [, entry]) =>
      entry.decision.budgetExpiredAt !== undefined && entry.decision.budgetExpiredAt > max
        ? entry.decision.budgetExpiredAt
        : max,
    Number.NEGATIVE_INFINITY,
  );
  return Object.fromEntries(
    pairs.map(([seat, entry]): [number, PrefetchedDecision] => [
      seat,
      entry.decision.action !== undefined &&
      !entry.decision.degraded &&
      !entry.decision.timedOut &&
      maxBudgetExpiredAt >= commitDeadline(entry.window, entry.decision)
        ? { ...entry, preservedOnTime: true }
        : entry,
    ]),
  );
}

// 并行决策可能先完成、后落盘。引擎用动作时间给转场计时，必须从实际交接时起算。
function atCommit(deps: OrchestratorDeps, action: Action): Action {
  return { ...action, ts: (deps.now ?? Date.now)() };
}

function commitDeadline(window: DecisionWindow, decision: AgentDecision): number {
  return Math.min(window.deadlineAt, decision.deadlineAt ?? Number.POSITIVE_INFINITY);
}

/** 核对动作本身的时间戳。真正落盘时刚好跨过阶段或模型截止，改用本阶段超时默认值。 */
function resolveAiCommit(
  deps: OrchestratorDeps,
  action: Action,
  decision: AgentDecision,
  window: DecisionWindow | undefined,
  fallback: () => Action | undefined,
  preservedOnTime = false,
): { action: Action; decision: AgentDecision; expired: boolean } {
  const committed = atCommit(deps, action);
  if (
    window === undefined ||
    decision.degraded === true ||
    decision.timedOut === true ||
    preservedOnTime ||
    committed.ts < commitDeadline(window, decision)
  ) {
    return { action: committed, decision, expired: false };
  }
  const fallbackAction = fallback();
  if (fallbackAction === undefined) {
    return {
      action: committed,
      decision: {
        action: undefined,
        degraded: true,
        timedOut: true,
        ...(decision.mappingRejected ? { mappingRejected: true } : {}),
      },
      expired: true,
    };
  }
  const timedOutAction = { ...fallbackAction, ts: committed.ts };
  return {
    action: timedOutAction,
    decision: {
      action: timedOutAction,
      degraded: true,
      timedOut: true,
      ...(decision.mappingRejected ? { mappingRejected: true } : {}),
    },
    expired: true,
  };
}

// 只在本次尝试的序号下显示临时文字。拒绝已经占用旧序号，重选要重新起一段。
function beginSpeech(output: OutputChannel, seat: number, id: number) {
  output.thinking?.(seat as never, id);
  return {
    onSpeechDelta: (text: string) => output.emit({ seat: seat as never, id, text, final: false }),
    onSpeechRetry: () => output.thinking?.(seat as never, id),
  };
}

/** 用包含拒绝原因的新投影征询一次。仍是第一次决策，不能用 REJECTED 的序号重新计时。 */
async function retryRejectedDecision(
  deps: OrchestratorDeps,
  record: GameRecord,
  seat: number,
  window: DecisionWindow,
  feedback: string,
  speechFallback?: () => Action,
) {
  const state = deps.registry.stateOf(record);
  let retry: AgentDecision;
  try {
    retry = await decideInWindow(
      deps,
      window,
      {
        seat,
        ctx: project({
          state,
          events: record.events,
          observer: seat as never,
          pending: pendingForPhase(state.phase),
        }),
        phase: state.phase,
        engineRetry: true,
        feedback,
        ...(speechFallback ? beginSpeech(deps.output, seat, state.seq + 1) : {}),
      },
      record,
    );
  } catch {
    retry = { action: undefined, degraded: true };
  }

  // 重选和兜底前都要重读，不能覆盖等模型时玩家已提交的票或自曝。
  const simultaneous =
    state.phase === 'DAY_SHERIFF_SIGNUP' || state.phase === 'DAY_SHERIFF_WITHDRAW';
  const currentTurn = async () => {
    const current = await loadForPlay(deps.registry, record.gameId);
    if (current === undefined) return undefined;
    const latest = deps.registry.stateOf(current);
    if (
      latest.phase !== state.phase ||
      latest.day !== state.day ||
      submittedInBatch(latest, seat) ||
      (!simultaneous && !isStillTheirTurn(state.phase, latest, seat))
    )
      return undefined;
    return { current, latest };
  };
  let turn = await currentTurn();
  if (!turn) return undefined;
  let expiredAt: number | undefined;
  if (retry.action !== undefined && !retry.timedOut && !retry.degraded) {
    const action = atCommit(deps, retry.action);
    if (action.ts < commitDeadline(window, retry)) {
      const result = await deps.registry.submit(
        deps.session,
        turn.current,
        action,
        turn.latest.seq,
        action.type === 'SPEECH' ? { speechSource: 'speaker' as const } : undefined,
      );
      if (!result.ok) return undefined;
      if (!result.events.some((event) => event.type === 'REJECTED')) {
        return { result, decision: { ...retry, action } };
      }
      turn = await currentTurn();
      if (!turn) return undefined;
    } else {
      expiredAt = action.ts;
      retry = {
        action: undefined,
        degraded: true,
        timedOut: true,
        ...(retry.mappingRejected ? { mappingRejected: true } : {}),
      };
    }
  }

  // 第二次非法动作不再请求模型。沿用本相位超时动作，丢弃未被采用的理由。
  const fallback = speechFallback?.() ?? timeoutActionFor(turn.latest, seat);
  if (!fallback) throw new Error(`缺少合法默认动作：${state.phase}`);
  const action =
    expiredAt === undefined ? atCommit(deps, fallback) : { ...fallback, ts: expiredAt };
  const result = await deps.registry.submit(
    deps.session,
    turn.current,
    action,
    turn.latest.seq,
    action.type === 'SPEECH' ? { speechSource: 'system' as const } : undefined,
  );
  if (!result.ok) return undefined;
  if (result.events.some((event) => event.type === 'REJECTED')) {
    throw new Error(`默认动作被拒绝：${state.phase} ${action.type}`);
  }
  if (retry.cancelled) {
    return {
      result,
      decision: {
        action,
        cancelled: true,
        ...(retry.mappingRejected ? { mappingRejected: true } : {}),
      },
    };
  }
  return {
    result,
    decision: {
      action,
      degraded: true,
      timedOut: retry.timedOut === true,
      ...(retry.failureReason ? { failureReason: retry.failureReason } : {}),
      ...(retry.mappingRejected ? { mappingRejected: true } : {}),
    },
  };
}

/**
 * 一次**成功** AI 决策的审计尾部：`DEGRADED`（如需要）→ `AI_THOUGHT`（RFC-014 / AC-15）。
 *
 * 普通路径与上警 / 退水的预取批量路径都必须走这里——之前批量路径直接 `submit` 后删
 * 缓存，跳过了这段，导致 9 条表态 0 条复盘理由（RFC-022 Round 1 B2）。
 */
async function appendDecisionAudit(
  registry: GameRegistry,
  record: GameRecord,
  input: {
    seat: number;
    phase: string;
    decision: AgentDecision;
    decisionSeq: number;
    degraded: boolean;
    timedOut: boolean;
    day?: number;
    isAi?: boolean;
    outcomeDecisionSeq?: number;
    speechSeq?: number;
    eventSeq?: number;
    actionType?: string;
    degradedReason?: string;
    flags?: DecisionOutcomeFlag[];
  },
): Promise<{
  record: GameRecord;
  degradedSeq?: number;
  degradedVisible?: boolean;
  outcome?: DecisionOutcomeEntry;
}> {
  let next = record;
  const { seat, phase, decision, decisionSeq } = input;
  let degradedSeq: number | undefined;
  let degradedVisible = false;
  const reason = input.degradedReason ?? (input.timedOut ? 'timeout' : 'model-error');

  if (input.degraded) {
    degradedSeq = next.events.length + 1;
    const event = {
      gameId: next.gameId,
      seq: degradedSeq,
      ts: Date.now(),
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: {
        seat,
        reason,
        phase,
        ...(decision.action?.type === 'SPEECH' ? { fallbackText: decision.action.text } : {}),
        ...(input.speechSeq === undefined ? {} : { speechSeq: input.speechSeq }),
      },
    } as EventEnvelope;
    const state = registry.stateOf(record);
    const scoped = { ...event, visibleTo: effectiveVisibility(event, state) };
    next = await registry.appendEvents(next, [scoped]);
    degradedVisible = isVisibleTo(scoped, record.playerSeat, state);
  }

  // 推理落盘（RFC-014 AC-3）：只写结构化 `reason`，供复盘逐条比对。
  if (decision.thought !== undefined && decision.action !== undefined) {
    const decided = decision.action;
    const rawTarget = 'target' in decided ? decided.target : undefined;
    // `AI_THOUGHT.target` 只接座位或弃权；`tear` 之类的选择走 `detail`（RFC-022 复盘）。
    const thoughtTarget =
      typeof rawTarget === 'number'
        ? rawTarget
        : rawTarget === 'abstain'
          ? 'abstain'
          : decided.type === 'SHERIFF_ORDER'
            ? decided.startSeat
            : undefined;
    const detail =
      decided.type === 'SHERIFF_SIGNUP'
        ? decided.run
          ? '上警'
          : '不上警'
        : decided.type === 'SHERIFF_WITHDRAW'
          ? decided.withdraw
            ? '退水'
            : '留在警上'
          : decided.type === 'BADGE_TRANSFER' && decided.target === 'tear'
            ? '撕毁警徽'
            : decided.type === 'SHERIFF_ORDER'
              ? `方向：${decided.direction === 'clockwise' ? '顺时针' : '逆时针'}`
              : undefined;
    next = await registry.appendEvents(next, [
      {
        gameId: next.gameId,
        seq: next.events.length + 1,
        ts: Date.now(),
        type: 'AI_THOUGHT',
        visibleTo: `self:${seat}`,
        payload: {
          reason: decision.thought.reason,
          decisionSeq,
          seat,
          phase,
          decisionAction: decided.type,
          ...(thoughtTarget === undefined ? {} : { target: thoughtTarget }),
          ...(detail === undefined ? {} : { detail }),
          ...(decision.thought.claim === undefined ? {} : { claim: decision.thought.claim }),
        },
      } as EventEnvelope,
    ]);
  }

  let outcome: DecisionOutcomeEntry | undefined;
  if (input.isAi === true) {
    const action = input.actionType ?? decision.action?.type;
    const anchorSeq =
      degradedSeq ??
      input.speechSeq ??
      input.eventSeq ??
      next.events.at(-1)?.seq ??
      input.outcomeDecisionSeq ??
      decisionSeq;
    const stateAfter = registry.stateOf(next);
    const visibleTo = decisionVisibility(
      { gameId: next.gameId, phase, seat, anchorSeq },
      stateAfter,
    );
    // 并发上警和退水必须结算。引擎接受了规则默认值，不能证明模型作出了选择。
    // 保留实际事件引用，取消和未知都不打断正在累计的连续失败。
    const status = input.degraded
      ? 'degraded'
      : decision.cancelled
        ? 'cancelled'
        : decision.action === undefined
          ? 'unknown'
          : 'adopted';
    const flags = new Set(input.flags);
    if (status === 'cancelled' || status === 'unknown') flags.add(status);
    outcome = {
      decisionSeq: input.outcomeDecisionSeq ?? decisionSeq,
      seat,
      day: input.day ?? stateAfter.day,
      phase,
      status,
      visibleTo,
      anchorSeq,
      ...(action === undefined ? {} : { actionType: action }),
      ...(input.eventSeq === undefined ? {} : { eventSeq: input.eventSeq }),
      ...(degradedSeq === undefined ? {} : { degradedSeq }),
      ...(input.speechSeq === undefined ? {} : { speechSeq: input.speechSeq }),
      ...(input.degraded ? { reason } : {}),
      ...(flags.size === 0 ? {} : { flags: [...flags] }),
    };
    next = await registry.recordDecisionOutcome(next, outcome);
    if (degradedSeq !== undefined) {
      degradedVisible = isOutcomeVisible(outcome, record.playerSeat, registry.stateOf(next));
    }
  }

  return degradedSeq === undefined
    ? { record: next, ...(outcome === undefined ? {} : { outcome }) }
    : { record: next, degradedSeq, degradedVisible, ...(outcome === undefined ? {} : { outcome }) };
}

class ReleasedGame extends Error {
  constructor(readonly record: GameRecord) {
    super('对局已释放');
  }
}

// 释放后仍保留对局编号及可能的终局快照。旧循环应停止，不能重放空事件流。
async function loadForPlay(registry: GameRegistry, id: string) {
  const record = await registry.getGame(id);
  if (record?.events.length === 0) throw new ReleasedGame(record);
  return record;
}

export async function runGame(deps: OrchestratorDeps): Promise<OrchestratorResult> {
  const progress = { steps: 0, skipped: 0 };
  let record: GameRecord;
  try {
    record = await advanceGame(deps, progress);
  } catch (error) {
    if (!(error instanceof ReleasedGame)) throw error;
    record = error.record;
  }
  deps.input.close();
  await deps.output.flush();
  return { record, ...progress };
}

async function advanceGame(
  deps: OrchestratorDeps,
  progress: Pick<OrchestratorResult, 'steps' | 'skipped'>,
) {
  const { registry, session } = deps;
  const maxSteps = deps.maxSteps ?? 500;
  const targetId = deps.gameId ?? session.gameIds[session.gameIds.length - 1] ?? '';
  const initial = await loadForPlay(registry, targetId);
  if (initial === undefined) throw new Error('没有可推进的对局');
  let record: GameRecord = initial;

  let voteBatch: Record<number, PrefetchedDecision> | null = null;
  let voteBatchKey = '';
  // 同一局连续降级计数（AC-12）：成功一次清零，第 3 次降级后随 `degraded` 消息
  // 带上 `consecutive`，前端据此置 `warned` 并显示「模型不稳定」。
  let degradationState: DegradationState = { consecutive: 0, total: 0, warned: false };

  while (progress.steps < maxSteps) {
    // 每轮都从存储重读：路由可能刚写入了玩家的发言，用读前的旧记录提交会把它覆盖掉
    // （评审 C-113 的双写丢更新）。
    const fresh = await loadForPlay(registry, record.gameId);
    if (fresh !== undefined) record = fresh;
    let state = registry.stateOf(record);
    if (state.phase === 'FINISHED') break;
    degradationState = degradationStateFor(record, record.playerSeat, state);

    // 放逐/警长投票是同时暗投：所有 AI 席位并发调用模型，只把提交串行化。
    // 否则 8 个席位串行等待，总耗时是单次调用之和，倒计时会先归零。
    if (BATCH_VOTE_PHASES.has(state.phase)) {
      const key = `${state.phase}|${state.day}`;
      if (voteBatchKey !== key) {
        voteBatch = await prefetchVotes(deps, record, state);
        voteBatchKey = key;
        // 上警/退水是公开同时表态：AI 决策已经在手，直接成批提交，不能等玩家先动。
        if (
          (state.phase === 'DAY_SHERIFF_SIGNUP' || state.phase === 'DAY_SHERIFF_WITHDRAW') &&
          voteBatch !== null
        ) {
          for (const key of Object.keys(voteBatch)
            .map(Number)
            .sort((a, b) => a - b)) {
            const prefetched = voteBatch[key];
            if (prefetched === undefined) continue;
            const latest = await loadForPlay(registry, record.gameId);
            if (latest === undefined) break;
            const latestState = registry.stateOf(latest);
            if (latestState.phase !== state.phase || latestState.day !== state.day) break;
            if (submittedInBatch(latestState, key)) {
              delete voteBatch[key];
              continue;
            }
            const origin = registry.decisionProgress(
              record.gameId,
              latestState.seq,
              latestState.phase,
              latestState.day,
              key,
            );
            let cached = prefetched.decision;
            // 同时表态也要在原截止点结算。若先等玩家再处理失败席位，就会丢掉预取的时限。
            const action = cached.action ?? defaultActionFor(latestState, key);
            if (action === undefined) continue;
            const resolved = resolveAiCommit(
              deps,
              action,
              cached.action === undefined ? { ...cached, degraded: true } : cached,
              prefetched.window,
              () => timeoutActionFor(latestState, key),
              prefetched.preservedOnTime,
            );
            if (resolved.expired && resolved.decision.action === undefined) continue;
            if (resolved.expired) cached = resolved.decision;
            let result = await registry.submit(session, latest, resolved.action, latestState.seq);
            if (!result.ok) continue;
            let engineRejected = origin?.engineRejected ?? false;
            let reselected = origin?.reselected ?? false;
            let committedType = resolved.action.type;
            const refusal = result.events.find((event) => event.type === 'REJECTED');
            if (refusal !== undefined) {
              const { code, message } = refusal.payload as { code: string; message: string };
              engineRejected = true;
              const retry = await retryRejectedDecision(
                deps,
                result.record,
                key,
                prefetched.window,
                `${code}：${message}`,
              );
              if (!retry) {
                delete voteBatch[key];
                continue;
              }
              cached = retry.decision;
              result = retry.result;
              reselected = true;
              committedType = retry.decision.action?.type ?? committedType;
            }
            const degraded = cached.degraded === true || cached.timedOut === true;
            const degradedReason = finalFailureReason(cached, engineRejected);
            const flags: DecisionOutcomeFlag[] = [];
            if (cached.mappingRejected === true || origin?.mappingRejected)
              flags.push('mapping-rejected');
            if (engineRejected) flags.push('engine-rejected');
            if (reselected) flags.push('reselect');
            if (degraded) flags.push('fallback');
            const firstEventSeq = result.events[0]?.seq ?? result.events.at(-1)?.seq;
            const audit = await appendDecisionAudit(registry, result.record, {
              seat: key,
              phase: state.phase,
              decision: cached,
              decisionSeq: result.version,
              degraded,
              timedOut: cached.timedOut === true,
              day: state.day,
              isAi: true,
              outcomeDecisionSeq: origin?.seq ?? prefetched.window.seq,
              ...(firstEventSeq === undefined ? {} : { eventSeq: firstEventSeq }),
              actionType: committedType,
              degradedReason,
              flags,
            });
            record = audit.record;
            degradationState = degradationStateFor(
              record,
              record.playerSeat,
              registry.stateOf(record),
            );
            if (audit.degradedSeq !== undefined && audit.degradedVisible) {
              deps.output.degraded?.(key as never, audit.degradedSeq, {
                reason: degradedReason,
                phase: state.phase,
                consecutive: degradationState.consecutive,
              });
            }
            delete voteBatch[key];
          }
        }
        // 并发调用期间玩家可能已经投票并推进了相位；重读后再继续。
        const latest = await loadForPlay(registry, record.gameId);
        if (latest !== undefined) record = latest;
        state = registry.stateOf(record);
        if (`${state.phase}|${state.day}` !== key) continue;
      }
    } else {
      voteBatch = null;
      voteBatchKey = '';
    }

    /**
     * **每个席位看自己的投影**（SEC-5）。
     *
     * 把玩家的投影递给 AI，等于让 AI 看到玩家的角色与私有知识——这正是
     * 「AI 不作弊」要防的事。投影的 `observer` 必须是这条决策的席位。
     */
    const currentRecord = record;
    const ctxFor = (observer: number) =>
      project({
        state,
        events: currentRecord.events,
        observer: observer as never,
        pending: pendingForPhase(state.phase),
      });

    // 狼队讨论是**限时聊天室**（RUL-14）：不走「一人一句」的行动者循环，
    // 而是让 AI 队友发言/准备、等玩家自由聊天或时间到，再把相位推进到投票。
    if (state.phase === 'NIGHT_WOLF_CHAT') {
      record = await driveWolfChat(deps, record);
      progress.steps += 1;
      continue;
    }

    let seat = seatToSpeak(state) ?? nextActor(state);
    if (seat === undefined) break;

    // 上警/退水是公开的同时表态：先把已经并发拿到的 AI 决策提交掉，
    // 不要因为玩家座位号在前，就让其他 8 个人的举手一直藏着。
    if (state.phase === 'DAY_SHERIFF_SIGNUP' || state.phase === 'DAY_SHERIFF_WITHDRAW') {
      const nextCached = Object.keys(voteBatch ?? {})
        .map(Number)
        .sort((a, b) => a - b)[0];
      if (nextCached !== undefined) seat = nextCached;
    }

    // 玩家触发点：白天发言（AC-11）与白天投票（AC-11 的「发言 → 投票」）。
    // 夜间的目标选择仍是另一套输入，先用注入的 `decide` 代劳。
    // 自由投票下，AI 的票之间留间隔，让玩家能看到票型逐条出现（RUL-15）。
    // 只有「玩家是狼且还没确认」时才放慢 AI 的票，让玩家看清票型跟票；
    // 玩家已确认（或玩家不是狼）就没必要再等，直接推进到夜晚结算。
    const playerIsWolf =
      state.seats.find((entry) => entry.seat === record.playerSeat)?.role === 'wolf' &&
      state.seats.find((entry) => entry.seat === record.playerSeat)?.alive === true;
    const playerConfirmed = (state.wolfVotes ?? []).some(
      (vote) => vote.seat === record.playerSeat && vote.confirmed !== false,
    );
    if (
      (state.phase === 'NIGHT_WOLVES' || state.phase === 'NIGHT_WOLF_RUNOFF') &&
      seat !== record.playerSeat &&
      playerIsWolf &&
      !playerConfirmed &&
      (deps.wolfVoteDelayMs ?? 0) > 0 &&
      (state.wolfVotes ?? []).some((vote) => vote.seat !== seat)
    ) {
      // 分段等待：玩家在这 1.2 秒内确认的话，立刻结束等待，不再等满。
      const until = Date.now() + (deps.wolfVoteDelayMs ?? 0);
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const latest = await loadForPlay(registry, record.gameId);
        if (latest === undefined) break;
        const latestState = registry.stateOf(latest);
        if (latestState.phase !== state.phase) break;
        const confirmed = (latestState.wolfVotes ?? []).some(
          (vote) => vote.seat === record.playerSeat && vote.confirmed !== false,
        );
        if (confirmed) break;
      }
    }

    const playerPhase = isPlayerPhase(state.phase);
    const isAi = seat !== record.playerSeat;
    const speechPhase = isSpeechPhase(state.phase);
    const speechFallback = (): Action => degradedSpeechAction(seat, degradationState.total);
    const speechStream = isAi && speechPhase ? beginSpeech(deps.output, seat, state.seq + 1) : {};
    let degraded = false;
    let timedOut = false;
    let mappingRejected = false;
    let cancelled = false;
    let engineRejected = false;
    let reselected = false;
    let decisionWindow: DecisionWindow | undefined;
    let preservedOnTime = false;
    let action: AgentDecision;
    if (!isAi && playerPhase) {
      const playerResult = await playerAction(seat, state.phase, deps, ctxFor(seat), record.gameId);
      // 路由可能已经收下了玩家的动作并唤醒了等待；轮询（stale）先看到状态变化时，
      // 这不是「没有动作」，而是「这一回合已经由服务端处理」。不能落入下面的 break。
      if (playerResult === null) {
        progress.steps += 1;
        continue;
      }
      action = playerResult;
    } else {
      try {
        const cached = voteBatch?.[seat];
        if (cached !== undefined) delete voteBatch?.[seat];
        preservedOnTime = cached?.preservedOnTime === true;
        decisionWindow =
          cached?.window ??
          openDecisionWindow(deps, state.seq, phaseDeadlineAt(deps, record, state.phase));
        action =
          cached?.decision ??
          (await decideInWindow(
            deps,
            decisionWindow,
            {
              seat,
              ctx: ctxFor(seat),
              phase: state.phase,
              ...speechStream,
            },
            record,
          ));
        timedOut = action.timedOut === true;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          action = { action: undefined, cancelled: true };
        } else if (speechPhase) {
          degraded = true;
          action = { action: speechFallback() };
        } else {
          action = { action: undefined, degraded: true };
        }
      }
    }
    // REJECTED 增加了事件序号，却没有发起新一轮决定。提交会释放交付对象，先取原请求标识。
    const origin = isAi
      ? registry.decisionProgress(record.gameId, state.seq, state.phase, state.day, seat)
      : undefined;
    const outcomeDecisionSeq = origin?.seq ?? decisionWindow?.seq ?? state.seq;
    engineRejected = origin?.engineRejected ?? false;
    reselected = origin?.reselected ?? false;
    mappingRejected = action.mappingRejected === true || origin?.mappingRejected === true;
    cancelled = action.cancelled === true;
    // RFC-022 §13.5：AI 没给动作时用合法默认动作收尾（上警=不上、退水=不退、
    // 警下投票=弃权、重投=第一个并列者、定序=第一个合法选项、归票=跳过、移交=撕徽）。
    // 玩家超时/跳过已经在 `playerAction` 里翻译成同一个默认动作。
    // 发言相位不适用「默认跳过」：PRD FR-21 / FEATURES F19 AC2 要求用一句 ≤10 字
    // 短句替代（并标 DEGRADED）。RUL-22 的「到点必须结算」仍然成立——短句就是
    // 这个相位的合法默认动作（权威顺序裁决见 RFCS.md §8.117）。
    const failedDecision = timedOut || degraded || action.degraded === true;
    if (action.action === undefined && action.cancelled !== true) {
      const fallback =
        speechPhase && failedDecision
          ? speechFallback()
          : timedOut || action.degraded === true
            ? timeoutActionFor(state, seat)
            : defaultActionFor(state, seat);
      // 补位动作没有模型理由。原本就有动作的独立审计仍保留，复盘另行检查其归属。
      if (fallback !== undefined) action = { ...action, action: fallback, thought: undefined };
    }
    if (failedDecision) degraded = true;
    if (action.action === undefined) {
      if (isAi) {
        if (speechPhase) deps.output.thinking?.(seat as never, state.seq + 1, { cancelled: true });
        const anchor = record.events.at(-1)?.seq ?? state.seq;
        const status = cancelled ? 'cancelled' : 'unknown';
        const flags: DecisionOutcomeFlag[] = cancelled ? ['cancelled'] : ['unknown'];
        if (mappingRejected) flags.push('mapping-rejected');
        if (engineRejected) flags.push('engine-rejected');
        if (reselected) flags.push('reselect');
        record = await registry.recordDecisionOutcome(record, {
          decisionSeq: outcomeDecisionSeq,
          seat,
          day: state.day,
          phase: state.phase,
          status,
          visibleTo: decisionVisibility(
            { gameId: record.gameId, phase: state.phase, seat, anchorSeq: anchor },
            state,
          ),
          anchorSeq: anchor,
          flags,
        });
      }
      // 玩家已被路由抢先确认/投票：重读后继续，不要停在旧回合上。
      if (state.phase === 'NIGHT_WOLVES' || state.phase === 'NIGHT_WOLF_RUNOFF') {
        progress.steps += 1;
        continue;
      }
      // 有行动者却没有动作：说明 AI 没给出动作，不能静默停在这里。
      break;
    }

    // **提交前再读一次**：等玩家输入的那段时间里，路由可能已经写入了别的动作
    // （比如玩家自己 POST 上来的发言）。用等待前的 `record` 提交会把它覆盖掉（B-R6-1）。
    const latest = (await loadForPlay(registry, record.gameId)) ?? record;
    // 等待期间玩家可能已经通过路由提交了这条发言。重读之后如果「该谁行动」变了，
    // 就不要再提交一次——否则会多出一条 `REJECTED / NOT_YOUR_TURN`（B-R7-1）。
    const latestState = registry.stateOf(latest);
    const stillTheirTurn = isStillTheirTurn(state.phase, latestState, seat);
    // 除了「该谁行动」之外，再显式检查「这个人是不是已经行动过了」：
    // 路由会先把玩家的票/发言写进事件流，再唤醒这里；只比 nextActor 在某些
    // 并发时序下仍可能拿到旧回合，导致重复提交一条 ALREADY_VOTED 把对局停住。
    const alreadyActed =
      submittedInBatch(latestState, seat) ||
      ((state.phase === 'DAY_SPEECH' ||
        state.phase === 'DAY_PK_SPEECH' ||
        state.phase === 'DAY_SHERIFF_SPEECH' ||
        state.phase === 'DAY_SHERIFF_PK') &&
        (state.phase === 'DAY_SHERIFF_SPEECH' || state.phase === 'DAY_SHERIFF_PK'
          ? (latestState.sheriffSpeech?.spoken ?? []).includes(seat as never)
          : (latestState.speech?.spoken ?? []).includes(seat as never))) ||
      (state.phase === 'DAY_SHERIFF_FINAL_SPEECH' && latestState.sheriffFinalSpeechDone === true);
    if (latestState.day !== state.day || !stillTheirTurn || alreadyActed) {
      progress.steps += 1;
      continue;
    }

    let commitAction = action.action;
    if (isAi) {
      const resolved = resolveAiCommit(
        deps,
        action.action,
        degraded ? { ...action, degraded: true } : action,
        decisionWindow,
        () => (speechPhase ? speechFallback() : timeoutActionFor(latestState, seat)),
        preservedOnTime,
      );
      if (resolved.expired && resolved.decision.action === undefined) break;
      commitAction = resolved.action;
      if (resolved.expired) {
        action = resolved.decision;
        degraded = true;
        timedOut = true;
      }
    }

    const submitOptions =
      isAi && commitAction.type === 'SPEECH'
        ? { speechSource: degraded ? ('system' as const) : ('speaker' as const) }
        : undefined;
    let result = await registry.submit(
      session,
      latest,
      commitAction,
      latestState.seq,
      submitOptions,
    );
    if (!result.ok) {
      // 版本冲突 = 别人（玩家路由请求或上一轮循环）刚提交过：重读即可，
      // 不能当成致命错误把整局停在这里。
      if (result.code === 'ALREADY_APPLIED') {
        progress.steps += 1;
        continue;
      }
      break;
    }

    // 只有引擎采纳的动作才能走下面的发言和理由记录路径。
    const rejected = result.events.find((event) => event.type === 'REJECTED');
    if (rejected !== undefined) {
      const payload = rejected.payload as { code?: string; message?: string };
      const detail = `${payload.code ?? 'REJECTED'}：${payload.message ?? ''}`;
      // AI 的动作被引擎拒绝：把原因回喂一次，让它换一个合法动作，而不是整局停住。
      if (seat !== record.playerSeat && decisionWindow !== undefined) {
        engineRejected = true;
        const resubmitted = await retryRejectedDecision(
          deps,
          result.record,
          seat,
          decisionWindow,
          detail,
          speechPhase ? speechFallback : undefined,
        );
        if (resubmitted === undefined) {
          progress.steps += 1;
          continue;
        }
        result = resubmitted.result;
        action = resubmitted.decision;
        timedOut = action.timedOut === true;
        degraded = action.degraded === true;
        reselected = true;
        mappingRejected = mappingRejected || action.mappingRejected === true;
        cancelled = action.cancelled === true;
      } else if (
        seat === record.playerSeat &&
        [
          'ALREADY_VOTED',
          'ALREADY_SPOKEN',
          'ALREADY_SIGNED_UP',
          'ALREADY_WITHDREW',
          'NOT_YOUR_TURN',
          'ALREADY_READY',
        ].includes(payload.code ?? '')
      ) {
        record = result.record;
        progress.steps += 1;
        continue;
      } else {
        throw new Error(`动作被拒绝：${detail}`);
      }
    }

    record = result.record;
    const speechEvent =
      isAi && speechPhase && action.action?.type === 'SPEECH'
        ? (result.events.find(
            (event) => isSpeechEvent(event) && (event.payload as { seat?: number }).seat === seat,
          ) ?? result.events.find((event) => isSpeechEvent(event)))
        : undefined;
    if (isAi && speechPhase && action.action?.type === 'SPEECH') {
      // 竞选发言的事件是 `SHERIFF_SPEECH`（RFC-022 §13.2），白天/归票仍是 `SPEECH`。
      if (speechEvent !== undefined) {
        const speechPayload = speechEvent.payload as SpeechPayload;
        deps.output.emit({
          seat: seat as never,
          id: speechEvent.seq,
          text: speechPayload.text ?? action.action.text,
          final: true,
          ...(speechPayload.speechSource === undefined
            ? {}
            : { speechSource: speechPayload.speechSource }),
        });
      }
    }
    const degradedReason = finalFailureReason(action, engineRejected || mappingRejected);
    const outcomeFlags: DecisionOutcomeFlag[] = [];
    if (mappingRejected || action.mappingRejected === true) outcomeFlags.push('mapping-rejected');
    if (engineRejected) outcomeFlags.push('engine-rejected');
    if (reselected) outcomeFlags.push('reselect');
    if (degraded || action.degraded === true) outcomeFlags.push('fallback');
    if (action.cancelled === true) outcomeFlags.push('cancelled');
    const primaryEventSeq = speechEvent?.seq ?? result.events[0]?.seq ?? result.events.at(-1)?.seq;
    const audit = await appendDecisionAudit(registry, record, {
      seat,
      phase: state.phase,
      decision: action,
      decisionSeq: result.version,
      degraded: degraded || action.degraded === true,
      timedOut,
      day: state.day,
      isAi,
      outcomeDecisionSeq,
      ...(speechEvent === undefined ? {} : { speechSeq: speechEvent.seq }),
      ...(primaryEventSeq === undefined ? {} : { eventSeq: primaryEventSeq }),
      actionType: action.action?.type ?? commitAction.type,
      degradedReason,
      flags: outcomeFlags,
    });
    record = audit.record;
    if (isAi) {
      degradationState = degradationStateFor(record, record.playerSeat, registry.stateOf(record));
      if (audit.degradedSeq !== undefined && audit.degradedVisible) {
        deps.output.degraded?.(seat as never, audit.degradedSeq, {
          reason: degradedReason,
          phase: state.phase,
          ...(action.action?.type === 'SPEECH' ? { fallbackText: action.action.text } : {}),
          ...(speechEvent === undefined ? {} : { speechSeq: speechEvent.seq }),
          consecutive: degradationState.consecutive,
        });
      }
    }

    progress.steps += 1;
    if (action.action?.type === 'SPEECH_SKIP') progress.skipped += 1;
  }

  return record;
}

/**
 * 玩家输入里表示「上警 / 退水」的词。
 *
 * 通道只传文本，所以这里定义唯一的文本协议：路由把按钮点击翻译成这些词，
 * 未来 UI 换文案时两条路径仍然一致。
 */
const RUN_WORDS: ReadonlySet<string> = new Set([
  'run',
  'yes',
  'y',
  '1',
  'true',
  '上警',
  '竞选',
  '参与',
]);
const WITHDRAW_WORDS: ReadonlySet<string> = new Set([
  'withdraw',
  'quit',
  'yes',
  'y',
  '1',
  'true',
  '退水',
  '退出',
]);

/** 回合按天、阶段与席位识别。暂选刀口等非终结动作也会递增版本号。 */
async function isCurrentPlayerTurn(
  registry: GameRegistry,
  gameId: string,
  phase: string,
  day: number,
  seat: number,
): Promise<boolean> {
  const latest = await registry.getGame(gameId);
  if (latest === undefined || latest.events.length === 0) return false;
  const state = registry.stateOf(latest);
  return state.day === day && isStillTheirTurn(phase, state, seat);
}

/** 玩家轮：问输入通道，把结果翻译成 action（AC-6 / AC-7）。 */
async function playerAction(
  seat: number,
  phase: string,
  deps: OrchestratorDeps,
  ctx: ProjectedContext,
  gameId: string,
): Promise<AgentDecision | null> {
  // 狼票和队友播报并行。结果弹窗仍由下方的 TurnGate 拦住。
  const wolfVote = phase === 'NIGHT_WOLVES' || phase === 'NIGHT_WOLF_RUNOFF';
  const stillCurrent = () => isCurrentPlayerTurn(deps.registry, gameId, phase, ctx.day, seat);
  if (!wolfVote) await deps.voiceGate?.waitForPlayback(stillCurrent);
  let gateKey: string | null = null;
  if (deps.turnGate !== undefined) {
    gateKey = turnKey(phase, ctx.day, seat);
    if ((await deps.turnGate.waitForReady(gateKey, stillCurrent)) === null) return null;
  } else if (!(await stillCurrent())) return null;
  const now = deps.now ?? Date.now;
  // 玩家可能在「不是自己行动」的瞬间通过路由确认/投票；如果此时编排层正阻塞在
  // 等输入上，会一直等到超时。这里同时轮询「是否已经轮不到我 / 相位是否已变」。
  let settled = false;
  const stale = (async (): Promise<{ kind: 'stale'; text: '' }> => {
    while (!settled) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (settled) break;
      if (!(await stillCurrent())) break;
    }
    return { kind: 'stale', text: '' };
  })();

  // 语音播完且阻塞弹窗关闭（客户端报 ready）之后，才算本轮开始。服务端从这里给整轮时长。
  const timeoutMs = timeoutForPhase(phase, deps.phaseTimers ?? loadPhaseTimers()) ?? 120_000;

  const inputPromise = deps.input.read({
    seat: seat as never,
    timeoutMs,
    kind:
      phase === 'DAY_VOTE' ||
      phase === 'DAY_VOTE_RUNOFF' ||
      phase === 'DAY_SHERIFF_VOTE' ||
      phase === 'DAY_SHERIFF_RUNOFF' ||
      phase === 'DAY_BADGE_TRANSFER'
        ? 'vote'
        : phase.startsWith('NIGHT') ||
            phase === 'DAY_SHERIFF_SIGNUP' ||
            phase === 'DAY_SHERIFF_WITHDRAW' ||
            phase === 'DAY_SHERIFF_ORDER'
          ? 'action'
          : 'speech',
  });

  // 计时开始后也可能再出现阻塞（例如天亮了弹窗姗姗来迟）。客户端的 blocked
  // 会由 TurnGate 记下来；这里把它转成输入通道的 pause/resume，服务端真正停表。
  let gateBlocked = gateKey !== null && deps.turnGate?.isBlocked(gateKey) === true;
  const pauseInput = deps.input as typeof deps.input & { pause?: () => void; resume?: () => void };
  if (gateBlocked) pauseInput.pause?.();
  if (deps.turnGate !== undefined && gateKey !== null) {
    const key = gateKey;
    void (async () => {
      while (!settled) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (settled) break;
        const blocked = deps.turnGate?.isBlocked(key) === true;
        if (blocked === gateBlocked) continue;
        gateBlocked = blocked;
        if (blocked) pauseInput.pause?.();
        else pauseInput.resume?.();
      }
    })();
  }

  const input = await Promise.race([inputPromise, stale]);
  settled = true;
  if (input.kind === 'stale') {
    deps.input.close();
    return null;
  }

  /** 夜间目标：取玩家给的座位；没有/不合法就退化到投影里的第一个合法目标。 */
  const nightTarget = (): number | undefined => {
    const parsed = input.kind === 'skip' ? Number.NaN : Number.parseInt(input.text, 10);
    if (!Number.isNaN(parsed)) return parsed;
    return ctx.legalTargets
      .filter(
        (target) =>
          typeof target === 'number' &&
          target !== seat &&
          !ctx.knowledge.teammates.includes(target as never),
      )
      .map((target) => Number(target))[0];
  };

  if (phase === 'NIGHT_WOLF_CHAT') {
    // 讨论可以说，也可以不说；空消息同样算「发过言」，相位会继续推进。
    return {
      action: {
        type: 'WOLF_CHAT',
        ts: now(),
        seat: seat as never,
        text: input.kind === 'skip' ? '' : input.text,
      },
    };
  }

  if (wolfVote || phase === 'NIGHT_SEER') {
    // 无暂选时，首投超时按弃权，重投自动投第一个并列者。
    if (wolfVote && (input.kind === 'timeout' || input.kind === 'skip')) {
      // 等输入时的 `ctx` 是进入等待前的快照：玩家可能在等待开始后才经路由提交
      // WOLF_VOTE（确认后才会唤醒等待）。这里必须重读最新状态，才能自动确认
      // 当前选择，而不是用旧快照把它覆盖成弃权（P-TIMEOUT / RUL-15）。
      const latestRecord = await loadForPlay(deps.registry, gameId);
      const latestState =
        latestRecord === undefined ? undefined : deps.registry.stateOf(latestRecord);
      const own = latestState?.wolfVotes?.find((vote) => vote.seat === seat);
      if (own !== undefined && own.confirmed === false) {
        return { action: { type: 'WOLF_VOTE_CONFIRM', ts: now(), seat: seat as never } };
      }
      // 已经确认（路由先确认、超时晚到）就不再重复提交，让主循环重读后继续。
      if (own !== undefined) return null;
      const fallback =
        phase === 'NIGHT_WOLF_RUNOFF'
          ? (ctx.legalTargets.find((target) => typeof target === 'number') ?? 'abstain')
          : 'abstain';
      return {
        action: {
          type: 'WOLF_VOTE',
          ts: now(),
          seat: seat as never,
          target: fallback as never,
          confirmed: true,
        },
      };
    }
    if (wolfVote && input.kind === 'speak' && Number.isInteger(Number(input.text.trim()))) {
      return {
        action: {
          type: 'WOLF_VOTE',
          ts: now(),
          seat: seat as never,
          target: Number(input.text.trim()) as never,
          confirmed: true,
        },
      };
    }
    const target = nightTarget();
    if (target === undefined) return { action: undefined };

    if (wolfVote) {
      return {
        action: { type: 'WOLF_VOTE', ts: now(), seat: seat as never, target: target as never },
      };
    }
    return {
      action: { type: 'SEER_CHECK', ts: now(), seat: seat as never, target: target as never },
    };
  }

  if (phase === 'NIGHT_WITCH') {
    // 文本格式：`none` / `heal:<seat>` / `poison:<seat>`；跳过等于不用药。
    if (input.kind === 'skip') {
      return { action: { type: 'WITCH_ACT', ts: now(), seat: seat as never, potion: 'none' } };
    }
    const [potion, rawTarget] = input.text.split(':');
    if (potion !== 'heal' && potion !== 'poison') {
      return { action: { type: 'WITCH_ACT', ts: now(), seat: seat as never, potion: 'none' } };
    }
    const target = Number.parseInt(rawTarget ?? '', 10);
    return {
      action: Number.isNaN(target)
        ? { type: 'WITCH_ACT', ts: now(), seat: seat as never, potion: 'none' }
        : {
            type: 'WITCH_ACT',
            ts: now(),
            seat: seat as never,
            potion,
            target: target as never,
          },
    };
  }

  if (phase === 'NIGHT_HUNTER_SHOOT' || phase === 'DAY_HUNTER_SHOOT') {
    const parsed = input.kind === 'skip' ? Number.NaN : Number.parseInt(input.text, 10);
    return {
      action: Number.isNaN(parsed)
        ? { type: 'HUNTER_SHOOT', ts: now(), seat: seat as never }
        : { type: 'HUNTER_SHOOT', ts: now(), seat: seat as never, target: parsed as never },
    };
  }

  /* ---- RFC-022：竞选 / 警徽 ---- */

  if (phase === 'DAY_SHERIFF_SIGNUP') {
    // 文本协议：`run` / `yes` / `1` / `上警` / `竞选` 表示上警；其余（含超时、跳过）默认不上警。
    const run =
      input.kind !== 'skip' &&
      input.kind !== 'timeout' &&
      RUN_WORDS.has(input.text.trim().toLowerCase());
    return { action: { type: 'SHERIFF_SIGNUP', ts: now(), seat: seat as never, run } };
  }

  if (phase === 'DAY_SHERIFF_WITHDRAW') {
    // 默认不退水（RFC-022 §13.5）；只有明确说「退水」才退。
    const withdraw =
      input.kind !== 'skip' &&
      input.kind !== 'timeout' &&
      WITHDRAW_WORDS.has(input.text.trim().toLowerCase());
    return { action: { type: 'SHERIFF_WITHDRAW', ts: now(), seat: seat as never, withdraw } };
  }

  if (phase === 'DAY_SHERIFF_VOTE' || phase === 'DAY_SHERIFF_RUNOFF') {
    const parsed = input.kind === 'skip' ? Number.NaN : Number.parseInt(input.text, 10);
    const legal = ctx.legalTargets.filter((target) => typeof target === 'number').map(Number);

    if (phase === 'DAY_SHERIFF_RUNOFF') {
      // 重投不能弃权：跳过/非法输入 → 第一个并列者（RFC-022 §13.5）。
      const target = legal.includes(parsed) ? parsed : legal[0];
      if (target === undefined) return { action: undefined };
      return {
        action: { type: 'SHERIFF_VOTE', ts: now(), seat: seat as never, target: target as never },
      };
    }

    // 首轮可以弃权；非候选目标按弃权处理，避免把必被拒绝的动作交给引擎。
    const target = legal.includes(parsed) ? parsed : 'abstain';
    return {
      action: {
        type: 'SHERIFF_VOTE',
        ts: now(),
        seat: seat as never,
        target: target as never,
      },
    };
  }

  if (phase === 'DAY_BADGE_TRANSFER') {
    const text = input.kind === 'skip' ? 'tear' : input.text.trim().toLowerCase();
    if (text === '' || text === 'tear' || text === '撕徽' || text === '撕警徽') {
      return { action: { type: 'BADGE_TRANSFER', ts: now(), seat: seat as never, target: 'tear' } };
    }
    const parsed = Number.parseInt(text, 10);
    const legal = ctx.legalTargets.filter((target) => typeof target === 'number').map(Number);
    return {
      action: {
        type: 'BADGE_TRANSFER',
        ts: now(),
        seat: seat as never,
        // 默认撕徽：非法目标不交给引擎（超时语义 → 撕徽，RFC-022 §13.5）。
        target: (legal.includes(parsed) ? parsed : 'tear') as never,
      },
    };
  }

  if (phase === 'DAY_SHERIFF_ORDER') {
    const raw = input.kind === 'skip' ? '' : input.text;
    const [rawStart, rawDirection] = raw.split(':');
    const start = Number.parseInt(rawStart ?? '', 10);
    const direction =
      rawDirection?.trim() === 'counterclockwise' || rawDirection?.trim() === '逆时针'
        ? 'counterclockwise'
        : rawDirection?.trim() === 'clockwise' || rawDirection?.trim() === '顺时针'
          ? 'clockwise'
          : undefined;
    const options = ctx.sheriffOrderOptions ?? [];
    const matched =
      options.find(
        (option) =>
          option.startSeat === start && (direction === undefined || option.direction === direction),
      ) ?? options.find((option) => option.startSeat === start);
    // 没有合法输入时沿用无警长默认（引擎算出的第一个合法选项，RFC-022 §13.5）。
    const chosen = matched ?? options[0];
    if (chosen === undefined) return { action: undefined };
    return {
      action: {
        type: 'SHERIFF_ORDER',
        ts: now(),
        seat: seat as never,
        startSeat: chosen.startSeat as never,
        direction: chosen.direction,
      },
    };
  }

  if (phase === 'DAY_VOTE' || phase === 'DAY_VOTE_RUNOFF') {
    // 投票轮把「目标席位」放在同一个 `text` 字段里；空 → 弃权。
    const parsed = input.kind === 'skip' ? Number.NaN : Number.parseInt(input.text, 10);

    // RUL-2：重投不能弃权，只能投并列者。玩家跳过时替他选一个并列者，
    // 否则会提交 abstain 被引擎拒绝（以前表现为整局中断）。
    if (phase === 'DAY_VOTE_RUNOFF' && Number.isNaN(parsed)) {
      const tied = ctx.legalTargets
        .filter((candidate) => typeof candidate === 'number')
        .map((candidate) => Number(candidate));
      if (tied.length > 0) {
        return {
          action: { type: 'VOTE', ts: now(), seat: seat as never, target: tied[0] as never },
        };
      }
    }

    return {
      action: {
        type: 'VOTE',
        ts: now(),
        seat: seat as never,
        target: (Number.isNaN(parsed) ? 'abstain' : parsed) as never,
      },
    };
  }

  if (input.kind === 'skip') {
    return { action: { type: 'SPEECH_SKIP', ts: now(), seat: seat as never } };
  }

  return {
    action: { type: 'SPEECH', ts: now(), seat: seat as never, text: input.text },
    speech: input.text,
  };
}

/**
 * 狼队讨论（RUL-14）：限时聊天室。
 *
 * - 模型队友先提出本夜意见，脚本队友在 `wolfReadyMs` 之后自动准备。
 * - 玩家通过路由自由发言；每收到一条新消息，AI 队友会基于更新后的上下文回一句。
 * - 讨论到时或玩家说「准备完成」后，未准备者由服务端代为准备。
 *
 * 计时只在这里发生，引擎保持纯函数（ARCH-4）。
 */
async function driveWolfChat(deps: OrchestratorDeps, initial: GameRecord): Promise<GameRecord> {
  const { registry, session } = deps;
  const timers = deps.phaseTimers ?? loadPhaseTimers();
  const chatMs = deps.wolfChatMs ?? timers.wolfChatMs;
  const readyMs = deps.wolfReadyMs ?? 0;
  const aiReady = deps.wolfAiReady ?? 'auto';
  const decisionSeqs: Partial<Record<number, number>> = {};
  let aiReadyUnlocked = false;
  let startedAt = phaseStartedAt(initial, 'NIGHT_WOLF_CHAT', timers, (deps.now ?? Date.now)());
  let record = initial;

  // 本夜内存活狼不变。轮次切换后，上一夜的计时器和模型响应不能再写入。
  const initialState = registry.stateOf(initial);
  const sameNight = (state: GameState) =>
    state.phase === 'NIGHT_WOLF_CHAT' && state.day === initialState.day;
  const playerSeat = initialState.seats.find((seat) => seat.isPlayer)?.seat;
  const wolves = initialState.seats.filter((seat) => seat.alive && seat.role === 'wolf');
  const playerIsWolf = wolves.some((seat) => seat.isPlayer);
  const aiWolves = wolves.filter((seat) => !seat.isPlayer).map((seat) => seat.seat);
  const maxMessages = 3;
  const messagesOf = (state: GameState, seat: number) =>
    (state.wolfChat ?? []).filter((entry) => entry.seat === seat);
  const ready = (state: GameState, seat: number) =>
    state.wolfReady?.some((id) => id === seat) ?? false;
  const progress = restoreWolfChat(initial, initialState.day, aiWolves, aiReady === 'model');
  const { nightStart, seenThrough, failedOpening } = progress;
  let needsOpinion = progress.needsOpinion;
  const playerChats = (game: GameRecord) =>
    game.events.filter(
      (event) =>
        event.seq > nightStart &&
        event.type === 'WOLF_CHAT_POSTED' &&
        (event.payload as { seat: number }).seat === playerSeat,
    );
  // 重入时按席恢复本夜的进度，末尾尚未回应的玩家发言仍要交给队友。
  let lastChatSeq = nightStart;
  const pendingPlayerChat = () =>
    playerIsWolf && aiReady === 'model' && (playerChats(record).at(-1)?.seq ?? 0) > lastChatSeq;

  // 只有「玩家是狼」时这个相位才有可操作的真人输入。和服务端计时用同一段门闸：
  // 玩家读到弹窗/听完语音前，狼聊的 100 秒不能先跑。
  let chatGateKey: string | null = null;
  if (playerIsWolf && playerSeat !== undefined && deps.turnGate !== undefined) {
    chatGateKey = turnKey('NIGHT_WOLF_CHAT', initialState.day, playerSeat);
    startedAt = await deps.turnGate.waitForReady(chatGateKey);
  }
  const chatStart = (now: number) =>
    chatGateKey === null || deps.turnGate === undefined
      ? startedAt
      : (deps.turnGate.startedAtFor(chatGateKey, now) ?? startedAt);
  const remainingMs = (now = (deps.now ?? Date.now)()) => chatStart(now) + chatMs - now;

  let reply: WolfReply | undefined;
  const decideWithinChat = async (seat: number, instruction?: string): Promise<AgentDecision> => {
    // 开场、跟聊和最终意见都用本次投影的快照序号。真人门闸只影响阶段起点。
    record = (await loadForPlay(registry, record.gameId)) ?? record;
    const current = registry.stateOf(record);
    if (!sameNight(current)) return { action: undefined };
    if (seenThrough[seat] === current.seq) return { action: undefined };
    const now = (deps.now ?? Date.now)();
    const window = openDecisionWindow(deps, current.seq, chatStart(now) + chatMs);
    // 未开始的决策没有超时故障。阶段到点由外层统一补准备。
    if (window.startedAt >= window.deadlineAt) return { action: undefined };
    seenThrough[seat] = current.seq;
    decisionSeqs[seat] = current.seq;
    const wolfChat: WolfChatContext = { requireOpinion: needsOpinion, remainingMs };
    const decision = await decideInWindow(deps, window, {
      seat,
      ctx: project({
        state: current,
        events: record.events,
        observer: seat as never,
        pending: 'chat',
      }),
      phase: 'NIGHT_WOLF_CHAT',
      wolfChat,
      ...(instruction === undefined ? {} : { instruction }),
    });
    if (decision.timedOut && wolfChat.sent === false) return { action: undefined };
    const mappingRejected = decision.mappingRejected === true || wolfChat.mappingRejected === true;
    const normalized: AgentDecision = {
      ...decision,
      ...(decision.timedOut ? { degraded: true } : {}),
      ...(mappingRejected ? { mappingRejected: true } : {}),
    };
    if (
      wolfChat.deadlineAt !== undefined &&
      normalized.action !== undefined &&
      !normalized.degraded &&
      !normalized.timedOut &&
      !normalized.cancelled
    ) {
      reply = {
        seat,
        decision: normalized,
        deadlineAt: wolfChat.deadlineAt,
        seq: current.seq,
        final: instruction !== undefined,
      };
    }
    return normalized;
  };
  const recordCancelled = async (
    seat: number,
    decision: AgentDecision,
    committed?: { actionType: string; eventSeq: number },
    decisionSeqOverride?: number,
  ): Promise<void> => {
    const latest = (await loadForPlay(registry, record.gameId)) ?? record;
    const state = registry.stateOf(latest);
    const anchor = committed?.eventSeq ?? latest.events.at(-1)?.seq ?? state.seq;
    let outcomeDecisionSeq =
      decisionSeqOverride ?? decisionSeqs[seat] ?? seenThrough[seat] ?? anchor;
    if (
      (latest.decisionOutcomes ?? []).some(
        (existing) =>
          existing.decisionSeq === outcomeDecisionSeq &&
          existing.seat === seat &&
          existing.phase === 'NIGHT_WOLF_CHAT',
      )
    ) {
      outcomeDecisionSeq = anchor;
    }
    const flags: DecisionOutcomeFlag[] = [];
    if (decision.mappingRejected === true) flags.push('mapping-rejected');
    flags.push('cancelled');
    const entry: DecisionOutcomeEntry = {
      decisionSeq: outcomeDecisionSeq,
      seat,
      day: initialState.day,
      phase: 'NIGHT_WOLF_CHAT',
      status: 'cancelled',
      visibleTo: decisionVisibility(
        { gameId: latest.gameId, phase: 'NIGHT_WOLF_CHAT', seat, anchorSeq: anchor },
        state,
      ),
      anchorSeq: anchor,
      ...(committed === undefined
        ? {}
        : { actionType: committed.actionType, eventSeq: committed.eventSeq }),
      flags,
    };
    record = await registry.recordDecisionOutcome(latest, entry);
  };
  const markDegraded = async (
    seat: number,
    decision?: AgentDecision,
    decisionSeqOverride?: number,
  ): Promise<DecisionOutcomeEntry | undefined> => {
    const reason =
      decision === undefined ? 'chat-timeout-or-error' : finalFailureReason(decision, false);
    // 等模型时玩家可能经路由写入 WOLF_CHAT；必须重读最新事件流再追加，
    // 不能用等待前的 record（否则会把并发发言覆盖掉）。
    const latest = (await loadForPlay(registry, record.gameId)) ?? record;
    if (!sameNight(registry.stateOf(latest))) return undefined;
    if (needsOpinion) failedOpening.add(seat);
    const state = registry.stateOf(latest);
    const event = {
      gameId: latest.gameId,
      seq: latest.events.length + 1,
      ts: (deps.now ?? Date.now)(),
      type: 'DEGRADED',
      visibleTo: 'wolves',
      payload: {
        seat,
        reason,
        phase: 'NIGHT_WOLF_CHAT',
        ...(needsOpinion ? { chatSeenThrough: seenThrough[seat] } : {}),
      },
    } as EventEnvelope;
    const scoped = { ...event, visibleTo: effectiveVisibility(event, state) };
    record = await registry.appendEvents(latest, [scoped]);
    const degradedEvent = record.events.at(-1);
    const degradedSeq = degradedEvent?.seq ?? event.seq;
    let outcomeDecisionSeq =
      decisionSeqOverride ?? decisionSeqs[seat] ?? seenThrough[seat] ?? degradedSeq;
    if (
      (latest.decisionOutcomes ?? []).some(
        (existing) =>
          existing.decisionSeq === outcomeDecisionSeq &&
          existing.seat === seat &&
          existing.phase === 'NIGHT_WOLF_CHAT',
      )
    ) {
      outcomeDecisionSeq = degradedSeq;
    }
    const flags: DecisionOutcomeFlag[] = [];
    if (decision?.mappingRejected === true) flags.push('mapping-rejected');
    flags.push('fallback');
    const entry: DecisionOutcomeEntry = {
      decisionSeq: outcomeDecisionSeq,
      seat,
      day: initialState.day,
      phase: 'NIGHT_WOLF_CHAT',
      status: 'degraded',
      visibleTo: scoped.visibleTo,
      anchorSeq: degradedSeq,
      degradedSeq,
      reason,
      flags,
    };
    record = await registry.recordDecisionOutcome(record, entry);
    const afterState = registry.stateOf(record);
    if (isOutcomeVisible(entry, record.playerSeat, afterState)) {
      const degradationState = degradationStateFor(record, record.playerSeat, afterState);
      deps.output.degraded?.(seat as never, degradedSeq, {
        reason,
        phase: 'NIGHT_WOLF_CHAT',
        consecutive: degradationState.consecutive,
      });
    }
    return entry;
  };

  const submit = async (
    seat: number,
    action: Action,
    decision?: AgentDecision,
    resumed = false,
  ): Promise<{ eventSeq?: number; degraded?: DecisionOutcomeEntry }> => {
    const latest = await registry.getGame(record.gameId);
    if (!latest?.events.length) return {};
    record = latest;
    const state = registry.stateOf(record);
    if (!sameNight(state)) return {};
    if (resumed && reply?.seq !== state.seq) return {};
    // 准备只锁定准备动作。讨论仍开放时，准备过的队友和其他存活狼一样可以跟聊。
    // 路由先提交准备再唤醒输入。到期和唤醒都只补尚未准备的席位。
    if (action.type === 'WOLF_READY' && ready(state, seat)) return {};
    // 路由可在等待最终回复期间收到新消息。先把它交给队友，不能用旧回复结束讨论。
    if (seat !== playerSeat && aiReadyUnlocked && pendingPlayerChat() && remainingMs() > 0)
      return {};
    if (action.type === 'WOLF_CHAT' && seat !== playerSeat) {
      // 以引擎实际保留的本夜文本为准，开场、跟聊与收尾使用同一限制。
      const previous = messagesOf(state, seat);
      const text = action.text.slice(0, WOLF_CHAT_LIMIT).trim();
      if (previous.length >= maxMessages || !text || text === previous.at(-1)?.text.trim())
        return {};
    }
    const modelReply = decision && reply?.decision === decision ? reply : undefined;
    const batch =
      modelReply?.seq === state.seq
        ? registry.pendingBatch(record.gameId, state.seq, state.phase, state.day)
        : undefined;
    if (modelReply) batch?.queueReply(modelReply, Date.now());
    // 核对动作本身的时间戳。检查后再取一次时钟可能刚好跨到截止点。
    const committed = atCommit(deps, action);
    const deadline = modelReply?.deadlineAt ?? decision?.deadlineAt;
    if (
      decision !== undefined &&
      seat !== playerSeat &&
      ((deadline !== undefined && committed.ts >= deadline) || remainingMs(committed.ts) <= 0)
    ) {
      batch?.close();
      // 已准备后自愿补说的内容过期，保留原准备，不需要代发。
      if (ready(state, seat)) return {};
      const degraded = await markDegraded(
        seat,
        {
          action: undefined,
          degraded: true,
          timedOut: true,
          ...(decision.mappingRejected ? { mappingRejected: true } : {}),
        },
        modelReply?.seq,
      );
      return degraded === undefined ? {} : { degraded };
    }
    const wolfDecision =
      decision && !decision.degraded && seat !== playerSeat
        ? {
            seq: modelReply?.seq ?? decisionSeqs[seat] ?? state.seq,
            mappingRejected: decision.mappingRejected === true,
          }
        : undefined;
    const result = await registry.submit(
      session,
      record,
      committed,
      state.seq,
      wolfDecision ? { wolfDecision } : undefined,
    );
    if (!result.ok) return {};
    record = result.record;
    if (seat !== playerSeat && result.events.some((event) => event.type === 'WOLF_CHAT_POSTED')) {
      needsOpinion = false;
      failedOpening.delete(seat);
    }
    // 自动准备、重复表态或被引擎拒绝的发言都没有可归属的模型理由。
    const expected = action.type === 'WOLF_CHAT' ? 'WOLF_CHAT_POSTED' : 'WOLF_READY_MARKED';
    const outcomeEvent = result.events.find((event) => event.type === expected);
    const accepted = outcomeEvent !== undefined;
    if (decision?.thought && !decision.degraded && accepted) {
      const audit = await appendDecisionAudit(registry, record, {
        seat,
        phase: state.phase,
        decision,
        decisionSeq: result.version,
        degraded: false,
        timedOut: false,
      });
      record = audit.record;
    }
    return outcomeEvent === undefined ? {} : { eventSeq: outcomeEvent.seq };
  };

  const chatFromAi = async (seat: number, trigger?: number): Promise<void> => {
    if (trigger === undefined && seenThrough[seat] !== undefined) return;
    if (trigger !== undefined && (seenThrough[seat] ?? 0) >= trigger) return;
    // 已用完开场的改选机会。只有新玩家消息才值得再问这名队友。
    if (failedOpening.has(seat)) {
      if (trigger === undefined || !playerChats(record).some((e) => e.seq === trigger)) return;
      failedOpening.delete(seat);
    }
    const current = registry.stateOf(record);
    const count = messagesOf(current, seat).length;
    if (count >= maxMessages || (trigger === undefined && (count > 0 || ready(current, seat))))
      return;
    const decision = await decideWithinChat(seat);
    if (decision.cancelled === true) {
      await recordCancelled(seat, decision);
      return;
    }
    if (decision.degraded === true || decision.timedOut === true) {
      await markDegraded(seat, decision);
      return;
    }
    if (decision.action?.type === 'WOLF_CHAT') await submit(seat, decision.action, decision);
    // 玩家还在讨论时，AI 不能靠一次 ready 决策提前收场；等玩家发过言或主动准备后再统一收尾。
    if (decision.action?.type === 'WOLF_READY' && aiReadyUnlocked) {
      await submit(seat, decision.action, decision);
    }
  };

  const markReady = async (seat: number): Promise<number | undefined> => {
    const { eventSeq } = await submit(seat, {
      type: 'WOLF_READY',
      ts: (deps.now ?? Date.now)(),
      seat: seat as never,
    });
    return eventSeq;
  };

  // 最终表态超时后仍要按原规则补准备。恢复和连续运行共用一次结算，不重新询问。
  const completeFinal = async (seat: number, degraded?: DecisionOutcomeEntry) => {
    const after = registry.stateOf(record);
    if (!sameNight(after) || ready(after, seat)) return;
    if (degraded?.degradedSeq === after.seq) {
      registry
        .pendingBatch(record.gameId, after.seq, after.phase, after.day)
        .queueDefaultReady(seat, after.seq);
    }
    await markReady(seat);
  };

  // 已读只代表请求看到过这条消息。若中断在实际写入之前，先交还原回答，再处理未读。
  if (aiReady === 'model') {
    const saved = registry.pendingWolfReply(
      record.gameId,
      initialState.seq,
      initialState.day,
      deps.now ?? Date.now,
    );
    if (saved && aiWolves.some((seat) => seat === saved.seat)) {
      const { seat } = saved;
      if ('posted' in saved) {
        await completeFinal(seat);
      } else {
        const { decision, final } = saved;
        // 未准备的队友仍需结算原请求。已准备的补充发言过期时，与连续运行一样直接丢弃。
        if (decision.timedOut || remainingMs() <= 0) {
          if (!ready(initialState, seat)) {
            const degraded = await markDegraded(
              seat,
              {
                action: undefined,
                timedOut: true,
                ...(decision.mappingRejected ? { mappingRejected: true } : {}),
              },
              saved.seq,
            );
            if (final && degraded) await completeFinal(seat, degraded);
          }
        } else if (
          decision.action?.type === 'WOLF_CHAT' ||
          (final && decision.action?.type === 'WOLF_READY')
        ) {
          reply = saved;
          const submitted = await submit(seat, decision.action, decision, true);
          if (
            final &&
            decision.action.type === 'WOLF_CHAT' &&
            messagesOf(registry.stateOf(record), seat).length >
              messagesOf(initialState, seat).length
          ) {
            await completeFinal(seat);
          } else if (final && submitted.degraded) {
            await completeFinal(seat, submitted.degraded);
          }
        }
      }
    }
  }

  // 开场时也可能收到玩家消息。只跳过开场的 AI 原话，按实际投影判断各席还需看哪些消息。
  for (const seat of aiWolves) await chatFromAi(seat);
  const openingEnd = progress.openingEnd ?? record.events.at(-1)?.seq ?? lastChatSeq;

  // AI 准备计时（生产 5 秒；测试 0 立即）
  const readyTimer =
    aiReady === 'model' || readyMs <= 0
      ? null
      : setTimeout(() => {
          void (async () => {
            for (const seat of aiWolves) await markReady(seat);
          })();
        }, readyMs);

  if (aiReady === 'auto' && readyMs <= 0) {
    for (const seat of aiWolves) await markReady(seat);
  }

  // 真实模型：每当有狼发言就重新思考；同一结论不重复刷屏（每个 AI 最多 3 条）。
  const finishDiscussion = async (instruction: string): Promise<void> => {
    for (const seat of aiWolves) {
      const current = registry.stateOf(record);
      if (!sameNight(current) || pendingPlayerChat()) break;
      if (ready(current, seat)) continue;
      if (failedOpening.has(seat)) {
        await markReady(seat);
        continue;
      }
      const decision = await decideWithinChat(seat, instruction);
      record = (await loadForPlay(registry, record.gameId)) ?? record;
      if (!sameNight(registry.stateOf(record))) break;
      if (pendingPlayerChat() && remainingMs() > 0) {
        if (decision.cancelled === true) await recordCancelled(seat, decision);
        else if (decision.degraded === true || decision.timedOut === true) {
          await markDegraded(seat, decision);
        }
        break;
      }
      if (decision.cancelled === true) {
        const readySeq = await markReady(seat);
        await recordCancelled(
          seat,
          decision,
          readySeq === undefined ? undefined : { actionType: 'WOLF_READY', eventSeq: readySeq },
        );
        continue;
      }
      let degradedEntry: DecisionOutcomeEntry | undefined;
      if (decision.degraded === true || decision.timedOut === true) {
        degradedEntry = await markDegraded(seat, decision);
      } else if (decision.action?.type === 'WOLF_CHAT' || decision.action?.type === 'WOLF_READY') {
        const submitted = await submit(seat, decision.action, decision);
        degradedEntry = submitted.degraded;
      }
      // 模型选了准备，但到提交时可能已经过期。只按实际落盘的准备状态补齐。
      await completeFinal(seat, degradedEntry);
    }
  };

  // 三个狼全是 AI：没有真人要等，不该傻等满 100 秒。
  // 开场各说一句后，再让每个 AI 做一次“还有补充吗”的最终表态，然后准备。
  if (
    !playerIsWolf &&
    aiReady === 'model' &&
    registry.stateOf(record).phase === 'NIGHT_WOLF_CHAT'
  ) {
    await finishDiscussion(
      '狼队讨论的发言机会有限。如果还有新的信息或刀口建议，输出 action=chat 并在 speech 里说明；如果没有补充，输出 action=ready。',
    );
    return record;
  }

  try {
    for (;;) {
      record = (await loadForPlay(registry, record.gameId)) ?? record;
      const state = registry.stateOf(record);
      if (!sameNight(state)) break;

      for (const event of record.events ?? []) {
        if (event.seq <= lastChatSeq) continue;
        if (event.type !== 'WOLF_CHAT_POSTED') continue;
        lastChatSeq = event.seq;
        const author = (event.payload as { seat: number }).seat;
        if (event.seq <= openingEnd && author !== playerSeat) continue;
        for (const seat of aiWolves) {
          if (seat !== author) await chatFromAi(seat, event.seq);
        }
        record = (await loadForPlay(registry, record.gameId)) ?? record;
        if (!sameNight(registry.stateOf(record))) break;
      }
      if (!sameNight(registry.stateOf(record))) break;

      const now = (deps.now ?? Date.now)();
      const remaining = remainingMs(now);
      if (remaining <= 0) {
        for (const wolf of wolves) await markReady(wolf.seat);
        break;
      }
      if (!playerIsWolf) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(100, remaining)));
        continue;
      }

      // 玩家是狼时，AI 必须给玩家留出讨论空间：
      // - 玩家主动准备，或
      // - 玩家已经发过言且安静了 15 秒
      // 才让 AI 做最后一次“补充/ready”表决。玩家没说话时不要抢先准备。
      if (pendingPlayerChat()) continue;
      const playerReady = playerSeat !== undefined && ready(registry.stateOf(record), playerSeat);
      const lastPlayerChatAt = playerChats(record).at(-1)?.ts;
      const playerQuiet = lastPlayerChatAt !== undefined && now - lastPlayerChatAt >= 15_000;
      if (aiReady === 'model' && !aiReadyUnlocked && (playerReady || playerQuiet)) {
        aiReadyUnlocked = true;
        await finishDiscussion(
          '玩家已经有足够时间讨论/或已经准备。现在给最终意见：如果还有新的意见，输出 action=chat 并在 speech 里说明；否则输出 action=ready 表示准备完成。',
        );
        record = (await loadForPlay(registry, record.gameId)) ?? record;
        if (!sameNight(registry.stateOf(record))) break;
        if (pendingPlayerChat()) {
          aiReadyUnlocked = false;
          continue;
        }
      }

      // 最终请求可能用完全部余量，不能再等一轮固定的输入轮询。
      const waitMs = Math.min(200, remainingMs());
      if (waitMs <= 0) continue;
      const chatsBefore = playerChats(record).length;

      const input = await deps.input.read({
        seat: playerSeat as never,
        timeoutMs: waitMs,
        kind: 'action',
      });

      record = (await loadForPlay(registry, record.gameId)) ?? record;
      if (!sameNight(registry.stateOf(record))) break;

      if (input.kind === 'timeout') continue;
      if (input.kind === 'skip') {
        if (playerSeat !== undefined) await markReady(playerSeat);
        continue;
      }

      // 玩家发了一条消息：如果路由还没写进事件流（测试通道），这里补写；
      // 路由已写的话不能重复写第二条。
      const alreadyWritten = playerChats(record).length > chatsBefore;

      if (playerSeat !== undefined && !alreadyWritten) {
        await submit(playerSeat, {
          type: 'WOLF_CHAT',
          ts: (deps.now ?? Date.now)(),
          seat: playerSeat as never,
          text: input.text,
        });
      }
    }
  } finally {
    if (readyTimer !== null) clearTimeout(readyTimer);
  }

  return record;
}
