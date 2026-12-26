import type {
  ApiError,
  SessionResponse,
  SubmitActionBody,
  TurnStatus,
  VoiceStatus,
} from '@shared/api';
import type { GameEvent } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { parseSseData, type StreamMessage } from '@shared/stream';
import { TruthViewSchema, type TruthView } from '@shared/truth';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import type { ReplaySnapshot } from '@shared/replay';
import type {
  PostmortemRequest,
  PostmortemResponse,
  PostmortemVoiceRequest,
} from '@shared/postmortem';
import type { AiMode } from '@shared/api';
import { ballotResult, type BallotReceipt } from './ballot-receipt';

/**
 * 浏览器侧的 HTTP 客户端（RFC-011 §3）。
 *
 * 它只做两件事：读投影、提交输入。**不推进状态机**（ARCH-9）——引擎在服务端。
 */

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface OpenStreamOptions {
  /** 从可信流序号之后续传（查询参数 `after`，兼容 EventSource 无法设置自定义头）。 */
  after?: number;
  /** 建流前已同步的权威投影业务版本（查询参数 `version`）。 */
  snapshotVersion?: number;
  /** 本次重连由超窗快照恢复触发（查询参数 `snapshot=1`）。 */
  snapshotRecovery?: boolean;
  /** SSE 连接建立完成回调。 */
  onOpen?: () => void;
  /** SSE 连接异常回调。 */
  onError?: () => void;
}

function streamUrl(baseUrl: string, gameId: string, options?: OpenStreamOptions): string {
  const base = `${baseUrl}/api/games/${gameId}/stream`;
  if (options === undefined) return base;
  const params = new URLSearchParams();
  if (options.after !== undefined && Number.isSafeInteger(options.after) && options.after >= 0) {
    params.set('after', String(options.after));
  }
  if (
    options.snapshotVersion !== undefined &&
    Number.isSafeInteger(options.snapshotVersion) &&
    options.snapshotVersion >= 0
  ) {
    params.set('version', String(options.snapshotVersion));
  }
  if (options.snapshotRecovery === true) {
    params.set('snapshot', '1');
  }
  const query = params.toString();
  return query.length === 0 ? base : `${base}?${query}`;
}

export interface GameViewResponse {
  version: number;
  /** 本局确定性视觉洗牌种子（RFC-033；旧客户端/测试夹具缺省时按 gameId 确定性派生）。 */
  seed?: number;
  view: ProjectedContext;
  /** 本人是否已可主动查看真相。旧响应缺省，不写入角色投影。 */
  truthAvailable?: boolean;
  /** 本局的 AI 来源与模型名；旧响应没有这个字段时按未知显示。 */
  ai?: { mode: AiMode; model: string | null };
  /** 本阶段最长等待时间；自动结算相位没有。 */
  timer?: {
    phase: string;
    totalSeconds: number;
    remainingSeconds: number;
    startedAt?: number;
  } | null;
  /** 服务端已配置云端 TTS 且声线包可用；旧响应无该字段时按浏览器语音处理。 */
  voiceTts?: boolean;
}

export type SubmitResult =
  | { ok: true; version?: number; receipt?: BallotReceipt }
  | {
      ok: false;
      version?: number;
      released?: boolean;
      uncertain?: boolean;
      error: ApiError | { message: string };
    };

/** 动作响应含整段本人可见历史。只核对本次提交产生的事件，避免旧拒绝盖住新结果。 */
function exposureResult(
  gameId: string,
  seat: number,
  expectedVersion: number,
  { version, events }: { version: number; events: GameEvent[] },
): SubmitResult {
  for (const event of events) {
    if (event.gameId !== gameId || !(event.seq > expectedVersion && event.seq <= version)) continue;
    if (
      event.type === 'SELF_EXPOSE' &&
      event.visibleTo === 'public' &&
      event.payload.seat === seat
    ) {
      return { ok: true };
    }
    if (
      event.type === 'REJECTED' &&
      event.visibleTo === `self:${seat}` &&
      event.payload.actionType === 'SELF_EXPOSE'
    ) {
      const message =
        event.payload.code === 'PHASE_MISMATCH'
          ? '当前阶段已无法自曝，牌局已更新。'
          : '自曝未生效，请查看最新的身份和存活状态。';
      return { ok: false, error: { message } };
    }
  }
  return { ok: false, error: { message: '尚未确认自曝结果，正在刷新牌局。' } };
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? '';
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
  }

  async session(): Promise<SessionResponse> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/session`, {
      credentials: 'same-origin',
    });
    return (await response.json()) as SessionResponse;
  }

  async game(gameId: string, pending?: string): Promise<GameViewResponse> {
    const query = pending === undefined ? '' : `?pending=${pending}`;
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}${query}`, {
      credentials: 'same-origin',
    });
    if (!response.ok) {
      // 410（已释放）必须抛错，调用方才能退到复盘；把错误体当视图会在渲染层崩。
      throw Object.assign(new Error(`读取对局失败：${response.status}`), {
        status: response.status,
      });
    }
    return (await response.json()) as GameViewResponse;
  }

  /** 提交玩家输入；409 时把服务端版本带回去，调用方据此重放。 */
  async submit(gameId: string, body: SubmitActionBody): Promise<SubmitResult> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/actions`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

    const { action } = body;
    const ballot = action.type === 'VOTE' || action.type === 'SHERIFF_VOTE';
    if (!response.ok) {
      // 对局释放是终态。接下来的网络中断不能把残局恢复成可投的一轮。
      if (ballot && response.status === 410)
        return { ok: false, released: true, error: { message: '本局已结束。' } };
      const error = (await response.json()) as ApiError;
      if (ballot && error.version !== undefined)
        return { ok: false, error, version: error.version };
      return { ok: false, error };
    }
    if (ballot)
      return ballotResult(
        gameId,
        action.type,
        action.seat,
        body.expectedVersion,
        await response.json(),
      );
    if (body.action.type === 'SELF_EXPOSE') {
      return exposureResult(gameId, body.action.seat, body.expectedVersion, await response.json());
    }
    return { ok: true };
  }

  /** 语音播放心跳/完成（RFC-025）：只影响真人回合门闸，不改游戏状态。 */
  async voiceStatus(gameId: string, status: VoiceStatus, seq = 0): Promise<void> {
    await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/voice`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status, seq }),
    });
  }

  /** RFC-027：按玩家可见的发言 seq 取一段声音；老服务端或失败返回 null，调用方回退浏览器语音。 */
  async voiceAudio(gameId: string, seq: number): Promise<Blob | null> {
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/games/${gameId}/voice/synthesize`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ seq }),
        },
      );
      if (!response.ok) return null;
      return await response.blob();
    } catch {
      return null;
    }
  }

  /** RFC-031：赛后拷问的 AI 问话 / 回答沿用同局声线；失败或旧服务端返回 null，调用方回退浏览器语音。 */
  async voicePostmortemAudio(gameId: string, seat: number, text: string): Promise<Blob | null> {
    const body: PostmortemVoiceRequest = { seat, text };
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/games/${gameId}/voice/postmortem`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) return null;
      return await response.blob();
    } catch {
      return null;
    }
  }

  /** 真人回合可操作门闸：ready 表示语音已停、弹窗已关、输入区可用。 */
  async turnStatus(gameId: string, status: TurnStatus): Promise<void> {
    await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/turn`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  }

  /** 到点仍未推进时的恢复入口；与开局入口同一接口，服务端保证幂等。 */
  async resume(gameId: string): Promise<{ started: boolean }> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/play`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!response.ok) return { started: false };
    const body = (await response.json()) as { started?: boolean };
    return { started: body.started === true };
  }

  /** 赛后拷问/甩锅（RFC-023）。 */
  async postmortem(gameId: string, body: PostmortemRequest): Promise<PostmortemResponse> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/postmortem`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`赛后对话失败：${response.status}`);
    return (await response.json()) as PostmortemResponse;
  }

  /** 复盘快照；未终局返回 null（RFC-014 AC-1）。 */
  async replay(gameId: string): Promise<ReplaySnapshot | null> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/replay`, {
      credentials: 'same-origin',
    });
    if (!response.ok) return null;
    const parsed = ReplaySnapshotSchema.safeParse(await response.json());
    return parsed.success ? (parsed.data as ReplaySnapshot) : null;
  }

  /** 新建一局并启动（「再来一局」）。 */
  async restart(
    aiMode: AiMode,
    mode: 'slaughter-side' | 'slaughter-all' = 'slaughter-side',
  ): Promise<string | null> {
    const created = await this.fetchImpl(`${this.baseUrl}/api/games`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      // 再来一局换一个玩家座位，避免每次都是 1 号。
      body: JSON.stringify({
        mode,
        aiMode,
        playerSeat: Math.floor(Math.random() * 9) + 1,
      }),
    });
    if (!created.ok) return null;
    const body = (await created.json()) as { gameId?: string };
    if (body.gameId === undefined) return null;

    await this.fetchImpl(`${this.baseUrl}/api/games/${body.gameId}/play`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    return body.gameId;
  }

  /** 复盘视角：把事件截断到 seq 后由服务端重新投影（RFC-014 AC-9）。 */
  async replayPerspective(
    gameId: string,
    seat: number,
    seq: number,
  ): Promise<{ seat: number; seq: number; view: ProjectedContext } | null> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/games/${gameId}/replay/seat/${seat}?seq=${seq}`,
      { credentials: 'same-origin' },
    );
    if (response.status === 410) throw Object.assign(new Error('该视角已不可用'), { status: 410 });
    if (!response.ok) return null;
    return (await response.json()) as { seat: number; seq: number; view: ProjectedContext };
  }

  /** 真相视图数据；活着的玩家会拿到 403（SEC-6）。 */
  async truth(gameId: string): Promise<TruthView | null> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/truth`, {
      credentials: 'same-origin',
    });
    if (!response.ok) return null;

    // 与客户端同一份契约（API-1）：服务端字段一改，这里会直接失败而不是静默错位。
    const parsed = TruthViewSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  }

  /** 同步草稿：超时由服务端用最后一次草稿提交（RFC-011 AC-6）。 */
  async draft(gameId: string, text: string): Promise<void> {
    await this.fetchImpl(`${this.baseUrl}/api/games/${gameId}/input`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  }

  /** 订阅流；`onMessage` 逐条回调，支持可选续传参数与生命周期回调。返回断开函数。 */
  openStream(
    gameId: string,
    onMessage: (message: StreamMessage) => void,
    options?: OpenStreamOptions,
  ): () => void {
    const source = new EventSource(streamUrl(this.baseUrl, gameId, options));
    let closed = false;

    source.onopen = () => {
      if (closed) return;
      options?.onOpen?.();
    };
    source.onmessage = (event: MessageEvent<string>) => {
      if (closed) return;
      const message = parseSseData(event.data);
      if (message !== undefined) onMessage(message);
    };
    source.onerror = () => {
      if (closed) return;
      options?.onError?.();
    };

    return () => {
      if (closed) return;
      closed = true;
      source.onopen = null;
      source.onmessage = null;
      source.onerror = null;
      source.close();
    };
  }
}
