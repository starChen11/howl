import type { MatchPresence } from '../presence';
import { Dialogue } from '../voice/dialogue';
import { HttpInputChannel } from './http';
import { SseOutputChannel } from './sse';
import { TurnGate } from './turn';
import { VoiceGate } from './voice';
import type { StreamBus } from '../stream/bus';

/**
 * 每个对局的通道实例（RFC-011 §2.3）。
 *
 * 生产侧的接线点：`POST /api/games/:id/actions` 把玩家敲的字交给这里挂起的
 * `HttpInputChannel`；`SseOutputChannel` 把 AI 的增量推到 RFC-010 的流。
 *
 * 这一层是**有状态的**（挂起的 Promise），所以不能放在 router 里临时 new。
 */

export interface GameChannels {
  input: HttpInputChannel;
  output: SseOutputChannel;
}

export class ChannelRegistry {
  readonly presence = new Map<string, MatchPresence>();
  release(gameId: string, abandoned: boolean) {
    this.byGame.get(gameId)?.input.cancel();
    this.byGame.delete(gameId);
    this.voiceGates.delete(gameId);
    this.turnGates.delete(gameId);
    this.presence.delete(gameId);
    if (abandoned) this.bus.end(gameId);
  }
  readonly dialogue = new Dialogue();
  private readonly byGame = new Map<string, GameChannels>();
  private readonly voiceGates = new Map<string, VoiceGate>();
  private readonly turnGates = new Map<string, TurnGate>();
  private readonly bus: StreamBus;

  constructor(bus: StreamBus) {
    this.bus = bus;
  }

  forGame(gameId: string): GameChannels {
    const existing = this.byGame.get(gameId);
    if (existing !== undefined) return existing;

    const created: GameChannels = {
      input: new HttpInputChannel(),
      output: new SseOutputChannel(this.bus, gameId),
    };
    this.byGame.set(gameId, created);
    return created;
  }

  voiceFor(gameId: string): VoiceGate {
    const existing = this.voiceGates.get(gameId);
    if (existing !== undefined) return existing;
    const created = new VoiceGate();
    this.voiceGates.set(gameId, created);
    return created;
  }

  /** 真人回合计时的「可操作」门闸；只为需要它的对局创建。 */
  turnFor(gameId: string): TurnGate {
    const existing = this.turnGates.get(gameId);
    if (existing !== undefined) return existing;
    const created = new TurnGate({ now: () => this.presence.get(gameId)?.now() ?? Date.now() });
    this.turnGates.set(gameId, created);
    return created;
  }

  /** 把玩家的一句话交给挂起的输入通道；没有人在等就返回 false。 */
  submit(gameId: string, text: string): boolean {
    return this.byGame.get(gameId)?.input.submit(text) ?? false;
  }

  /** 同步草稿（超时时会用它提交）。 */
  setDraft(gameId: string, text: string): void {
    this.byGame.get(gameId)?.input.setDraft(text);
  }
}
