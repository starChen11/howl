import { applyEvent } from '@engine/apply';
import { STUDIO_WOLF_RULE } from '@shared/studio';
import { createInitialState } from '@engine/init';
import { step } from '@engine/step';
import type { GameState, SeatId, WinMode } from '@shared/domain';
import type { GameEvent } from '@shared/events';
import type { AgentDecision, Decider } from '../ai/agent';
import type { RecordingJournal } from './journal';
import { CHAT_OPEN, CHAT_REPLY, CHAT_CLOSE, sceneDirection } from '../llm/prompts/studio';
import { nextActor, pendingForPhase, seatToSpeak } from '../orchestrator';
import { project } from '../project';
import { choiceOf } from '../replay/choice';
import type { Delivery } from '../delivery';
import { checkedJapanese } from '../voice/dialogue';

export type Take = { ja: string; delivery?: Delivery } | { ja?: never; delivery: Delivery };
export interface RecordedMatch {
  state: GameState;
  events: GameEvent[];
  takes: Map<number, Take>;
  decisions: {
    at: number;
    thought: number;
    day: number;
    witch?: { actor: SeatId; knownKillTarget: SeatId | null; pass: boolean };
  }[];
}

interface RecordOptions {
  journal?: RecordingJournal;
  gameId: string;
  seed: number;
  mode: WinMode;
  signal: AbortSignal;
  decide: Decider;
  onTurn: (day: number, phase: string, seq: number) => void;
}

function wolfSpeaker(state: GameState) {
  const active = state.seats.filter(
    (s) => s.alive && s.role === 'wolf' && !state.wolfReady?.includes(s.seat),
  );
  const lines = state.wolfChat ?? [];
  const first = active.find((s) => !lines.some((line) => line.seat === s.seat));
  if (first) return { seat: first.seat, instruction: CHAT_OPEN };
  // 有队友说过话时给每位仍在场且未确认的狼队成员一次接话机会。只有她本人能决定是否使用。
  const response = active.find(
    (s) =>
      lines.some((l) => l.seat !== s.seat) && lines.filter((l) => l.seat === s.seat).length === 1,
  );
  if (response) return { seat: response.seat, instruction: CHAT_REPLY };
  return { seat: active[0]?.seat, instruction: CHAT_CLOSE };
}

/** 没有真人和计时器。每步仍由相同的 project、合法动作和引擎完成，拒绝用默认操作代演。 */
export async function recordMatch(options: RecordOptions): Promise<RecordedMatch> {
  const { gameId, seed, mode, signal } = options;
  const start = { seed, mode, playerSeat: null };
  const initial = createInitialState({ gameId, ...start });
  const started = step(initial, {
    type: 'START',
    ts: options.journal?.started ?? Date.now(),
    ...start,
  });
  let state = started.state;
  const events = [...started.events];
  const takes = new Map<number, Take>();
  const decisions: RecordedMatch['decisions'] = [];
  while (state.phase !== 'FINISHED') {
    signal.throwIfAborted();
    const { phase, day } = state;
    const chat = phase === 'NIGHT_WOLF_CHAT' ? wolfSpeaker(state) : undefined;
    const actor = chat?.seat ?? seatToSpeak(state) ?? nextActor(state);
    const seat = state.seats.find((s) => s.seat === actor)?.seat;
    if (!seat) throw new Error('当前阶段缺少行动者');
    const ctx = project({ state, events, observer: seat, pending: pendingForPhase(phase) });
    options.onTurn(day, phase, state.seq);
    const instruction = chat?.instruction ?? sceneDirection(phase);
    const turn = { seat, ctx, phase, signal, ...(instruction ? { instruction } : {}) };
    const key = ['turn', state.seq, day, phase, seat].join('/');
    const previous = options.journal?.read<AgentDecision>(key);
    let feedback: string | undefined;
    // 只有视频赛制或引擎拒绝了动作才纠错。错译或缺少音频时保留中文，不重做已经生效的选择。
    for (let attempt = 0; attempt < 2; attempt++) {
      const decision =
        previous ?? (await options.decide({ ...turn, ...(feedback ? { feedback } : {}) }));
      signal.throwIfAborted();
      const { action, thought } = decision;
      if (
        !action ||
        decision.degraded ||
        !('seat' in action) ||
        action.seat !== seat ||
        !thought?.reason.trim()
      ) {
        throw new Error('行动或独白缺失');
      }
      if (chat?.instruction === CHAT_CLOSE && action.type !== 'WOLF_READY') {
        feedback = CHAT_CLOSE;
      } else if (
        (phase === 'NIGHT_WOLVES' || phase === 'NIGHT_WOLF_RUNOFF') &&
        (action.type !== 'WOLF_VOTE' ||
          action.target === 'abstain' ||
          action.confirmed === false ||
          !ctx.legalTargets.includes(action.target))
      ) {
        // 真人桌的全员弃权与旧回放的直接下刀都不能用于视频局。不得替模型选人。
        feedback = STUDIO_WOLF_RULE + '。请从当前合法目标中投一票。';
      } else {
        const next = step(state, action);
        const rejected = next.events.find((e) => e.type === 'REJECTED');
        if (!rejected) {
          const first = next.events[0];
          if (!first) throw new Error('行动未产生事件');
          if (!previous) options.journal?.append(key, decision);
          const audit: GameEvent = {
            gameId,
            seq: next.state.seq + 1,
            ts: action.ts,
            type: 'AI_THOUGHT',
            visibleTo: `self:${seat}`,
            payload: {
              seat,
              phase,
              reason: thought.reason,
              decisionSeq: next.state.seq,
              ...choiceOf(action),
            },
          };
          remember(takes, next.events, audit, seat, decision);
          decisions.push({
            at: first.seq,
            thought: audit.seq,
            day,
            ...(action.type === 'WITCH_ACT'
              ? {
                  witch: {
                    actor: seat,
                    knownKillTarget: ctx.knowledge.knownKillTarget,
                    pass: action.potion === 'none',
                  },
                }
              : {}),
          });
          events.push(...next.events, audit);
          state = applyEvent(next.state, audit);
          break;
        }
        feedback = rejected.payload.message;
      }
      if (previous || attempt === 1) throw new Error('行动未被引擎接受');
    }
  }
  return { state, events, takes, decisions };
}

function remember(
  takes: Map<number, Take>,
  events: GameEvent[],
  audit: GameEvent,
  seat: SeatId,
  decision: AgentDecision,
) {
  const thought = decision.thought;
  const inner = thought && checkedJapanese(thought.reason, thought.reasonJa, seat);
  if (inner) takes.set(audit.seq, { ja: inner });
  for (const event of events) {
    if (
      event.type !== 'SPEECH' &&
      event.type !== 'SHERIFF_SPEECH' &&
      event.type !== 'LAST_WORDS' &&
      event.type !== 'WOLF_CHAT_POSTED'
    )
      continue;
    if (event.payload.seat !== seat) continue;
    const ja = checkedJapanese(event.payload.text, decision.speechJa, seat);
    if (ja)
      takes.set(event.seq, { ja, ...(decision.delivery ? { delivery: decision.delivery } : {}) });
    else if (!decision.speechJa && decision.delivery)
      takes.set(event.seq, { delivery: decision.delivery });
  }
}
