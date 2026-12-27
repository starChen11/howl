import { randomInt, randomUUID } from 'node:crypto';

import type { Action } from '@shared/actions';
import type { WinMode, SeatId } from '@shared/domain';
import { isSpeechEvent, type EventEnvelope, type SpeechPayload } from '@shared/events';
import type { CreateGameBody, GameSummary } from '@shared/api';
import type { AiMode } from '@shared/api';

import { createInitialState } from '@engine/init';
import { replay } from '@engine/replay';
import { createEngine } from '@engine/step';
import { visibleHistory } from '../project';
import { logGame } from '../diagnostics';
import { resetUsage } from '../llm/usage';
import { aiModesResponse } from '../ai-mode';
import { keepFinishedUsage, replayForRead } from '../replay/normalize';
import { buildReplaySnapshot } from '../replay/snapshot';
import { settleAction, type ActionSettlement } from '../ai/decision-settlement';
import { DEFAULT_APPLIERS, DEFAULT_HANDLERS } from '@engine/step';
import { DEFAULT_TRANSITIONS } from '@engine/transitions';

import {
  decisionProgress,
  pendingBatch,
  pendingReadyFault,
  pendingWolfReply,
  settleBatch,
  writeBatch,
  type MetaStore,
} from './meta-store';
import {
  decisionVisibility,
  withDecisionOutcome,
  type DecisionOutcomeEntry,
} from '../ai/decision-outcome';

/**
 * 基于 `MetaStore` 的门面（RFC-008 §2.4）：**不自建存储**。
 *
 * 事件流是唯一权威（ARCH-9）：`GameState` 一律由 `replay(events)` 得到，不另存一份
 * 可变状态与它对账——两份状态迟早不一致，而且没人知道哪份是对的。
 */

export interface GameRecord {
  gameId: string;
  seed: number;
  mode: WinMode;
  /** 本局的 AI 来源：真实模型或离线脚本。开局后不改。 */
  aiMode: AiMode;
  /** 真实模型对战时给玩家显示的具体模型名；离线演示不带。 */
  modelName?: string;
  playerSeat: SeatId;
  status: 'active' | 'finished';
  events: EventEnvelope[];
  createdAt: number;
  finishedAt?: number;
  /** 终局快照由 RFC-014 填充；本 RFC 只留字段。 */
  snapshot?: unknown;
  /** 已应用过的动作，用于区分「重试」与「旧版本冲突」（§2.3）。 */
  applied: { version: number; type: string; seat: number }[];
  /** 服务端决策结果账本（RFC-010 §2.6）；旧记录可缺省。 */
  decisionOutcomes?: DecisionOutcomeEntry[];
}

type CommitRecord = (value: GameRecord) => Promise<GameRecord>;

export interface SubmitOptions {
  /** 仅服务端传入原决定，拒绝或玩家行动不结算。 */
  settlement?: ActionSettlement;
  /** 服务端可信发言来源；玩家动作不提供来源（RFC-007 §2.9）。 */
  speechSource?: NonNullable<SpeechPayload['speechSource']>;
  /** 只由编排层传入，不从玩家请求体取值。 */
  wolfDecision?: { seq: number; mappingRejected: boolean };
}

export interface SessionRecord {
  id: string;
  createdAt: number;
  gameIds: string[];
}

/** 完整事件流保留的局数（Q-008-1 的假设）。 */
export const KEEP_FULL_EVENTS = 3;
/** 单会话对局上限（Q-008-3 的假设）。 */
export const MAX_GAMES_PER_SESSION = 20;
/** 会话存活时间：7 天（Q-008-2 的假设）。 */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 引擎实例与配置：构造一次即可，它本身是无状态的纯函数集合。 */
const engine = createEngine({
  transitions: DEFAULT_TRANSITIONS,
  handlers: DEFAULT_HANDLERS,
  appliers: DEFAULT_APPLIERS,
});

const sessionKey = (id: string): string => `session:${id}`;
const gameKey = (id: string): string => `game:${id}`;

export class GameRegistry {
  private readonly store: MetaStore;

  constructor(store: MetaStore) {
    this.store = store;
  }

  async createSession(): Promise<SessionRecord> {
    const session: SessionRecord = { id: randomUUID(), createdAt: Date.now(), gameIds: [] };
    await this.store.set(sessionKey(session.id), session);
    return session;
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    return this.store.get<SessionRecord>(sessionKey(id));
  }

  async listGames(session: SessionRecord): Promise<GameSummary[]> {
    const summaries: GameSummary[] = [];
    for (const gameId of session.gameIds) {
      const record = await this.store.get<GameRecord>(gameKey(gameId));
      if (record === undefined) continue;
      summaries.push({
        gameId: record.gameId,
        status: record.status,
        createdAt: record.createdAt,
        ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
      });
    }
    return summaries;
  }

  async createGame(session: SessionRecord, body: CreateGameBody): Promise<GameRecord> {
    const seed = body.seed ?? randomInt(1, 2 ** 31 - 1);
    const playerSeat = (body.playerSeat ?? 1) as SeatId;

    const initial = createInitialState({ gameId: randomUUID(), seed, mode: body.mode, playerSeat });
    const start = engine.step(initial, {
      type: 'START',
      ts: Date.now(),
      seed,
      mode: body.mode,
      playerSeat,
    } as Action);

    const record: GameRecord = {
      gameId: initial.gameId,
      seed,
      mode: body.mode,
      aiMode: body.aiMode ?? 'scripted',
      ...(body.aiMode === 'model' ? { modelName: aiModesResponse().model } : {}),
      playerSeat,
      status: start.state.phase === 'FINISHED' ? 'finished' : 'active',
      events: start.events,
      createdAt: Date.now(),
      applied: [],
    };

    await this.store.set(gameKey(record.gameId), record);

    // 会话里记录该局；超过上限时最旧的先释放（Q-008-3）。
    session.gameIds.push(record.gameId);
    if (session.gameIds.length > MAX_GAMES_PER_SESSION) {
      // 超限**不删记录**：删掉会让旧局从会话里消失、`GET` 变成 404，而 §2.5 的语义是
      // 「仍列出全部对局、已释放的返回 410」。所以只清事件流，记录留着。
      //
      // 挑「最旧的、**还持有事件流**的那一局」：一直取 gameIds[0] 会反复释放同一局，
      // 列表却不缩短——第 22 局之后第 2 局仍然留着事件（C-66）。
      for (const gameId of session.gameIds) {
        const candidate = await this.store.get<GameRecord>(gameKey(gameId));
        if (candidate !== undefined && candidate.events.length > 0) {
          await this.release(gameId);
          break;
        }
      }
    }
    await this.store.set(sessionKey(session.id), session);

    return record;
  }

  async getGame(gameId: string): Promise<GameRecord | undefined> {
    return this.store.get<GameRecord>(gameKey(gameId));
  }

  pendingBatch(gameId: string, version: number, phase: string, day: number) {
    return pendingBatch(this.store, gameId, version, phase, day);
  }

  decisionProgress(gameId: string, version: number, phase: string, day: number, seat: number) {
    return decisionProgress(this.store, gameId, version, phase, day, seat);
  }

  pendingWolfReply(gameId: string, version: number, day: number, now: () => number) {
    return pendingWolfReply(this.store, gameId, version, day, now);
  }

  /** 由事件流重建状态。**不缓存**可变状态（§4）。 */
  stateOf(record: GameRecord) {
    return replay(record.events as never);
  }

  /**
   * 只保留**该席位可见**的事件（B1）。
   *
   * 直接把 `step` 返回的事件全给客户端，会把 `server` 可见的 `PLAYER_DIED`（含死因）
   * 与夜间相位一起送出去——那正是 RFC-007 的 C-28 修掉的泄漏，不能在 HTTP 层重新开个口子。
   */
  visibleEventsOf(record: GameRecord, seat: SeatId): EventEnvelope[] {
    return visibleHistory(record.events, seat).visible;
  }

  /**
   * 提交一个动作。
   *
   * 版本语义（§2.3）：
   * - 等于当前版本 → 执行；
   * - 小于当前版本 → 若该版本上的**同一 action** 已应用过，返回 `ALREADY_APPLIED`；
   *   否则 `VERSION_MISMATCH`；
   * - 大于当前版本 → `VERSION_MISMATCH`。
   */
  async submit(
    session: SessionRecord,
    record: GameRecord,
    action: Action,
    expectedVersion: number,
    options?: SubmitOptions,
  ): Promise<
    | {
        ok: true;
        record: GameRecord;
        events: EventEnvelope[];
        version: number;
        outcome?: DecisionOutcomeEntry;
      }
    | { ok: false; code: 'ALREADY_APPLIED' | 'VERSION_MISMATCH'; version: number }
  > {
    const state = this.stateOf(record);
    logGame(record.gameId, 'action', {
      version: state.seq,
      expectedVersion,
      phase: state.phase,
      action,
    });
    const currentVersion = state.seq;

    if (expectedVersion !== currentVersion) {
      const sameAction = record.applied.some(
        (entry) =>
          entry.version === expectedVersion &&
          entry.type === action.type &&
          entry.seat === ('seat' in action ? action.seat : -1),
      );
      logGame(record.gameId, 'rejected', {
        version: currentVersion,
        expectedVersion,
        phase: state.phase,
        action,
        code: sameAction ? 'ALREADY_APPLIED' : 'VERSION_MISMATCH',
      });
      return {
        ok: false,
        code: sameAction ? 'ALREADY_APPLIED' : 'VERSION_MISMATCH',
        version: currentVersion,
      };
    }

    const result = engine.step(state, action);
    // 来源只由服务端写入。真人输入、脚本与模型的主动发言统一标注，避免暴露玩家席位。
    const events = result.events.map((event) => {
      if (!isSpeechEvent(event)) return event;
      const payload = event.payload as SpeechPayload;
      // 旧调用方代其他席位提交且未声明来源时保留缺省，交给旧记录解析器核验。
      const speechSource =
        options?.speechSource ?? (payload.seat === record.playerSeat ? 'speaker' : undefined);
      return speechSource === undefined
        ? event
        : { ...event, payload: { ...payload, speechSource } };
    });

    let updated: GameRecord = {
      ...record,
      events: [...record.events, ...events],
      applied: [
        ...record.applied,
        { version: expectedVersion, type: action.type, seat: 'seat' in action ? action.seat : -1 },
      ],
    };

    // 狼聊的有效动作与请求序号同时落盘。即使随后未及记录理由，重进也能查到原结果。
    const wolf = options?.wolfDecision;
    if (
      wolf &&
      state.phase === 'NIGHT_WOLF_CHAT' &&
      (action.type === 'WOLF_CHAT' || action.type === 'WOLF_READY') &&
      action.seat !== record.playerSeat
    ) {
      const expected = action.type === 'WOLF_CHAT' ? 'WOLF_CHAT_POSTED' : 'WOLF_READY_MARKED';
      const seq = events.find((event) => event.type === expected)?.seq;
      if (seq !== undefined) {
        updated = withDecisionOutcome(updated, {
          decisionSeq: wolf.seq,
          seat: action.seat,
          day: state.day,
          phase: state.phase,
          status: 'adopted',
          visibleTo: decisionVisibility(
            { gameId: record.gameId, phase: state.phase, seat: action.seat, anchorSeq: seq },
            result.state,
          ),
          anchorSeq: seq,
          actionType: action.type,
          eventSeq: seq,
          ...(wolf.mappingRejected ? { flags: ['mapping-rejected'] } : {}),
        });
      }
    }

    if (
      !wolf &&
      action.type === 'WOLF_READY' &&
      state.phase === 'NIGHT_WOLF_CHAT' &&
      action.seat !== record.playerSeat
    ) {
      const fault = pendingReadyFault(
        this.store,
        record.gameId,
        currentVersion,
        state.day,
        action.seat,
      );
      const entry =
        fault === undefined
          ? undefined
          : record.decisionOutcomes?.find(
              (item) =>
                item.seat === action.seat &&
                item.degradedSeq === fault &&
                item.status === 'degraded',
            );
      const ready = events.find((event) => event.type === 'WOLF_READY_MARKED');
      if (entry && ready)
        updated = withDecisionOutcome(updated, {
          ...entry,
          actionType: 'WOLF_READY',
          eventSeq: ready.seq,
        });
    }

    // 记账和降级是被采纳动作的一部分。先拼好这批事件，最后只写一次，避免中断留下半条记录。
    const settled =
      options?.settlement && 'seat' in action && action.seat !== record.playerSeat
        ? settleAction(record.gameId, action, state, result.state, events, options.settlement)
        : undefined;
    const write: CommitRecord = async (value) => {
      const version = value.events.at(-1)?.seq ?? result.state.seq;
      const committed = settled?.problem ? [...events, settled.problem] : events;
      if (result.state.phase === 'FINISHED') {
        value.status = 'finished';
        value.finishedAt = Date.now();
        // 终局快照：状态释放（事件流被清）之后复盘仍然可读（RFC-014 AC-13）。
        value.snapshot = buildReplaySnapshot(result.state, value.events, {
          gameId: value.gameId,
          seed: value.seed,
          finishedAt: value.finishedAt,
          aiMode: value.aiMode,
          playerSeat: value.playerSeat,
        });
      }
      logGame(record.gameId, 'events', { phase: result.state.phase, version, events: committed });
      await writeBatch(this.store, gameKey(record.gameId), value, record.gameId, (batch) =>
        batch.advance(currentVersion, version, committed, action, result.state),
      );
      if (value.status === 'finished') await this.enforceRetention(session);
      return value;
    };
    if (!settled) updated = await write(updated);
    else if (settled.problem)
      updated = await this.appendEvents(updated, [settled.problem], {
        outcome: settled.outcome,
        write,
      });
    else updated = await this.recordDecisionOutcome(updated, settled.outcome, write);
    // version 对应本次引擎动作，后续理由仍按此序号关联。
    return {
      ok: true,
      record: updated,
      events,
      version: result.state.seq,
      ...(settled ? { outcome: settled.outcome } : {}),
    };
  }

  /**
   * 追加一批**原始事件**（不经过 `step`）。
   *
   * 降级轮的事件（`DEGRADED` + 短句 `SPEECH`）由服务端直接产出，不是玩家动作，
   * 所以需要一个不经过动作校验的入口（C-87）。`seq` 已由调用方保证连续。
   */
  async appendEvents(
    record: GameRecord,
    events: EventEnvelope[],
    transaction?: { outcome: DecisionOutcomeEntry; write?: CommitRecord },
  ): Promise<GameRecord> {
    const updated: GameRecord = { ...record, events: [...record.events, ...events] };

    // 终局之后还可能追加事件（例如最后一条 AI_THOUGHT，C-176）：快照必须跟着重建，
    // 否则复盘会少掉最后那一轮的推理。
    if (updated.status === 'finished') {
      const rebuilt = buildReplaySnapshot(this.stateOf(updated), updated.events, {
        gameId: updated.gameId,
        seed: updated.seed,
        finishedAt: updated.finishedAt ?? Date.now(),
        aiMode: updated.aiMode,
        playerSeat: updated.playerSeat,
      });
      updated.snapshot = keepFinishedUsage(record, rebuilt);
    }

    const write: CommitRecord =
      transaction?.write ??
      (async (value) => {
        await writeBatch(this.store, gameKey(record.gameId), value, record.gameId, (batch) =>
          batch.advance(record.events.at(-1)?.seq ?? 0, value.events.at(-1)?.seq ?? 0, events),
        );
        return value;
      });
    return transaction
      ? this.recordDecisionOutcome(updated, transaction.outcome, write)
      : write(updated);
  }

  /**
   * 记录一次 AI 最终决策结果（RFC-010 §2.4 / §2.6）。
   * 独立记账时重读最新记录。与事件合写时沿用同一笔写入，不能重读旧事件覆盖待提交的动作。
   */
  async recordDecisionOutcome(
    record: GameRecord,
    entry: DecisionOutcomeEntry,
    write?: CommitRecord,
  ): Promise<GameRecord> {
    if (write) return write(withDecisionOutcome(record, entry));
    const latest = (await this.store.get<GameRecord>(gameKey(record.gameId))) ?? record;
    if (latest.events.length === 0) return latest;
    const updated = withDecisionOutcome(latest, entry);
    await this.store.set(gameKey(record.gameId), updated);
    return updated;
  }

  /** 释放：只保留最近 `KEEP_FULL_EVENTS` 局的完整事件流（§2.5）。 */
  async release(gameId: string): Promise<void> {
    const record = await this.store.get<GameRecord>(gameKey(gameId));
    if (record === undefined) return;
    const snapshot = record.status === 'finished' ? replayForRead(record) : undefined;
    await this.store.set(gameKey(gameId), {
      ...record,
      ...(snapshot ? { snapshot } : {}),
      events: [],
      decisionOutcomes: [],
    });
    settleBatch(this.store, gameId);
    resetUsage(gameId);
  }

  /** 只在本**会话**范围内保留最近几局的完整事件流：别的会话的局不能被波及。 */
  async enforceRetention(session: SessionRecord): Promise<void> {
    const finished: GameRecord[] = [];

    for (const gameId of session.gameIds) {
      const record = await this.store.get<GameRecord>(gameKey(gameId));
      if (record !== undefined && record.status === 'finished' && record.events.length > 0) {
        finished.push(record);
      }
    }

    finished.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    for (const stale of finished.slice(KEEP_FULL_EVENTS)) {
      await this.release(stale.gameId);
    }
  }
}
