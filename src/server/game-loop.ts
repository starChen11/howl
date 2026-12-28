import type { WinMode } from '@shared/domain';
import { MatchPresence } from './presence';
import { localConfig } from './llm/local';
import type { LlmConfig } from './llm/config';
import type { InputChannel, OutputChannel } from '@shared/channels';
import type { AiMode } from '@shared/api';

import type { Decider } from './ai/agent';
import { loadPhaseTimers } from './config/phase-timers';
import { runGame } from './orchestrator';
import type { GameRegistry, SessionRecord } from './store/game-registry';
import type { ChannelRegistry } from './channels/session';

/**
 * 整局入口（RFC-012 §5 AC-15 / AC-16）。
 *
 * 一局从开局推进到 `FINISHED`：
 * - AI 席位 → 注入的 `Decider`（生产是模型，端到端是脚本替身）；
 * - 玩家席位 → `ChannelRegistry` 里挂起的输入通道（`POST /actions` 兑现）；
 * - 发言增量 → `SseOutputChannel` 推到 RFC-010 的流。
 *
 * **不双写**：玩家发言只经一条路径写入（`orchestrator` 每轮重读，见 RFC-011 C-113）。
 */

export interface GameLoopOptions {
  registry: GameRegistry;
  channels: ChannelRegistry;
  /** 按对局与它选择的 AI 来源构造 decider（模型需要 gameId 与 seq）。 */
  makeDecider: (gameId: string, aiMode: AiMode, mode: WinMode, config?: LlmConfig) => Decider;
  /** 测试可注入更短的步数上限。 */
  maxSteps?: number;
}

/** RUL-14：脚本局 5 秒后准备；e2e 可用 `HOWL_WOLF_READY_MS=0` 压短。 */
export function resolveWolfReadyMs(env: Record<string, string | undefined> = process.env): number {
  return Number(env['HOWL_WOLF_READY_MS'] ?? 5_000);
}

export class GameLoop {
  private readonly running = new Map<string, Promise<void>>();
  private closing = false;
  async endOthers(session: SessionRecord, id: string) {
    const others = session.gameIds.filter((other) => other !== id && this.isRunning(other));
    await Promise.all(others.map((other) => this.end(other)));
  }
  async end(gameId: string) {
    const { channels, registry } = this.options;
    const life = channels.presence.get(gameId);
    life?.stop();
    if (life) channels.forGame(gameId).input.cancel();
    await registry.abandon(gameId);
    await this.running.get(gameId);
  }
  async shutdown() {
    this.closing = true;
    await Promise.all(Array.from(this.running.keys(), (id) => this.end(id)));
  }
  private readonly options: GameLoopOptions;

  constructor(options: GameLoopOptions) {
    this.options = options;
  }

  isRunning(gameId: string): boolean {
    return this.running.has(gameId);
  }

  /**
   * 启动一局。已经在跑就返回 `false`（幂等，避免双击开两局）。
   */
  start(session: SessionRecord, gameId: string): boolean {
    if (this.closing || this.running.has(gameId)) return false;
    const { channels } = this.options;
    const life = new MatchPresence(
      (paused) => channels.forGame(gameId).input.setSuspended(paused),
      () => {
        void this.end(gameId);
      },
    );
    channels.presence.set(gameId, life);
    this.running.set(
      gameId,
      this.run(session, gameId, life).finally(() => {
        this.running.delete(gameId);
      }),
    );
    return true;
  }

  private async run(session: SessionRecord, gameId: string, life: MatchPresence): Promise<void> {
    const { channels } = this.options;
    const registry = this.options.registry.forRun(life);
    let config: ReturnType<typeof localConfig> | undefined;
    try {
      const record = await registry.getGame(gameId);
      if (!record || record.status !== 'active' || !record.events.length || life.signal.aborted)
        return;
      const aiMode = record.aiMode;
      config = record.local ? localConfig(record.local) : undefined;
      const decide = this.options.makeDecider(gameId, aiMode, record.mode, config);
      const channel = channels.forGame(gameId);
      const output: OutputChannel = channel.output;
      const input: InputChannel = channel.input;

      const phaseTimers = loadPhaseTimers();
      await runGame({
        registry,
        session,
        gameId,
        input,
        output,
        voiceGate: channels.voiceFor(gameId),
        dialogue: channels.dialogue,
        turnGate: channels.turnFor(gameId),
        life,
        decide: async (input) => {
          await life.wait();
          const signal = input.signal ? AbortSignal.any([input.signal, life.signal]) : life.signal;
          signal.throwIfAborted();
          // 已发出的请求可以完成。提交动作前由编排层等待恢复，不消耗本轮决策预算。
          return decide({ ...input, signal, beforeRequest: () => life.wait() });
        },
        // RUL-14 的时限：生产读环境变量（e2e 用极短时限），引擎本身不读时钟。
        wolfChatMs: phaseTimers.wolfChatMs,
        // RUL-14：脚本替身 5 秒后准备（RUL-17 之前就是 5 秒）；e2e 可用
        // HOWL_WOLF_READY_MS=0 压短。真实模型由 wolfAiReady='model' 自己决定准备。
        wolfReadyMs: resolveWolfReadyMs(),
        wolfVoteMs: phaseTimers.wolfVoteMs,
        phaseTimers,
        wolfVoteDelayMs: Number(process.env['HOWL_WOLF_VOTE_DELAY_MS'] ?? 0),
        wolfAiReady: aiMode === 'scripted' ? 'auto' : 'model',
        ...(this.options.maxSteps === undefined ? {} : { maxSteps: this.options.maxSteps }),
      });
    } catch (error) {
      // 循环失败不能让进程静默——至少留下一条可查的日志（生产入口开了 logger）。
      if (!life.signal.aborted)
        console.error(
          '[game-loop] 推进失败',
          gameId,
          error instanceof Error ? error.name : 'unknown',
        );
    } finally {
      const aborted = life.signal.aborted;
      life.stop();
      channels.release(gameId, aborted);
      await config?.local.close();
    }
  }
}
