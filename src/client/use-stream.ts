import type { StreamMessage } from '@shared/stream';

/**
 * 流式状态机（RFC-010 §2.1）。
 *
 * **不依赖 DOM**：这样它可以在 node 环境里单测，也方便 RFC-012 的界面直接复用。
 * 界面只负责把 `state.text` 与 `state.phase` 渲染出来。
 */

export type StreamPhase = 'idle' | 'thinking' | 'speaking' | 'done' | 'degraded' | 'error';

export interface StreamState {
  phase: StreamPhase;
  seat: number | null;
  /** 已收到的正文（逐字累加）。 */
  text: string;
  /** 首字到达的时间戳，用于 NFR-1 的测量口径。 */
  firstDeltaAt: number | null;
  /** 最近一条消息的 `seq`，重连时作为 `Last-Event-ID`。 */
  lastId: number | null;
  /** 当前这段发言的 id（同一段发言的多个 delta 共享它）。 */
  speechId: number | null;
  /** 是否已提示「模型不稳定」。 */
  warned: boolean;
  /** 尚未追上投影的已授权公告，不能靠上一条发言猜阶段。 */
  latestFallback: Extract<StreamMessage, { type: 'degraded' }> | null;
  /** `phase` 变成 `speaking` 之前是否经历过 `thinking`。 */
  sawThinking: boolean;
  /** 最近一条 `degraded` 消息带来的短句；没有 `fallbackText` 时为 null。 */
  fallbackText: string | null;
  /** 最近一条终稿的可信来源（只用于展示系统代发，不含任何诊断）。 */
  speechSource: 'speaker' | 'system' | 'uncertain' | null;
  /** 最近一条降级公告关联的原发言事件序号。 */
  fallbackSpeechSeq: number | null;
  /** 已从服务端权威投影确认提交的最高业务版本，用于清理并拦截过期草稿。 */
  committedVersion: number;
  /** 最近一次 `error` 消息原因（如 `SNAPSHOT_REQUIRED`），恢复后清空。 */
  errorMessage: string | null;
  /** 超窗时服务端交接的可信流恢复位置（可选）。 */
  resumeAfter: number | null;
}

export const initialStreamState: StreamState = {
  phase: 'idle',
  seat: null,
  text: '',
  firstDeltaAt: null,
  lastId: null,
  speechId: null,
  warned: false,
  latestFallback: null,
  sawThinking: false,
  fallbackText: null,
  speechSource: null,
  fallbackSpeechSeq: null,
  committedVersion: 0,
  errorMessage: null,
  resumeAfter: null,
};

function clearDraftFields(state: StreamState): StreamState {
  return {
    ...state,
    phase: 'idle',
    seat: null,
    text: '',
    firstDeltaAt: null,
    speechId: null,
    sawThinking: false,
    fallbackText: null,
    speechSource: null,
    fallbackSpeechSeq: null,
  };
}

export function streamReducer(state: StreamState, message: StreamMessage, now = 0): StreamState {
  // 超窗等 error 帧由服务端回显请求游标（可能小于当前 lastId），不得被乱序守卫吞掉，
  // 且绝不倒退已记录的 lastId。
  if (message.type === 'error') {
    const isDraft = state.phase === 'thinking' || state.phase === 'speaking';
    const base = isDraft ? clearDraftFields(state) : state;
    return {
      ...base,
      phase: 'error',
      lastId: state.lastId === null ? message.id : Math.max(state.lastId, message.id),
      errorMessage: message.message,
      warned: state.warned || (message.message === 'SNAPSHOT_REQUIRED' && message.warned === true),
      resumeAfter: message.resumeAfter ?? null,
    };
  }

  // 乱序 / 重放：`id` 变小就丢掉。**同一条发言的增量共享同一个 `id`**（它是那条事件的
  // `seq`），所以只有终结类消息才按 `<=` 判重——否则第二个 delta 会被自己挡掉。
  if (state.lastId !== null && message.id < state.lastId) return state;

  // 已被权威投影版本覆盖的未定稿草稿（直跳、改选后跳过、阶段推进）一律丢弃，绝不复活；
  // `done` / `degraded` 属已定稿记录，不在此拦截，避免晚到来源或告警丢失。
  if (
    (message.type === 'thinking' || message.type === 'delta') &&
    message.id <= state.committedVersion
  ) {
    return state;
  }

  // 终稿一旦到达，重发的草稿和思考信号都不能再覆盖终稿。
  if (state.lastId === message.id && (state.phase === 'done' || state.phase === 'degraded')) {
    return state;
  }

  const clearedError =
    state.errorMessage !== null || state.resumeAfter !== null
      ? { ...state, errorMessage: null, resumeAfter: null }
      : state;

  if (message.type === 'thinking' && message.cancelled) {
    if (state.speechId !== message.id || state.seat !== message.seat) return state;
    return clearDraftFields(clearedError);
  }

  // 新一段发言：`text` / `firstDeltaAt` 必须重置，否则第二段会把第一段的正文接上去，
  // per-speech 的首字延迟也会一直停在上一段（C-89）。
  const base =
    message.type === 'thinking'
      ? {
          ...clearedError,
          text: '',
          firstDeltaAt: null,
          sawThinking: false,
          fallbackText: null,
          speechSource: null,
          fallbackSpeechSeq: null,
        }
      : clearedError;

  switch (message.type) {
    case 'thinking':
      return {
        ...base,
        phase: 'thinking',
        seat: message.seat,
        lastId: message.id,
        speechId: message.id,
        sawThinking: true,
      };
    case 'delta': {
      // 没有 thinking 的流（例如缓存命中）：第一条 delta 也算新一段发言。
      const sameSpeech = base.speechId === message.id && base.seat === message.seat;
      return {
        ...base,
        phase: 'speaking',
        sawThinking: sameSpeech ? base.sawThinking : false,
        seat: message.seat,
        text: (sameSpeech ? base.text : '') + message.text,
        firstDeltaAt: sameSpeech ? (base.firstDeltaAt ?? now) : now,
        lastId: message.id,
        speechId: message.id,
        fallbackText: null,
        ...(sameSpeech ? {} : { speechSource: null, fallbackSpeechSeq: null }),
      };
    }
    case 'done': {
      const sameSpeech = base.speechId === message.id && base.seat === message.seat;
      return {
        ...base,
        phase: 'done',
        seat: message.seat,
        // 空文本的 `done` 是「跳过发言」或没有正文的事件，不能把已经逐字收到的正文抹掉。
        text: message.text.length > 0 ? message.text : sameSpeech ? base.text : '',
        firstDeltaAt: sameSpeech ? base.firstDeltaAt : null,
        sawThinking: sameSpeech ? base.sawThinking : false,
        lastId: message.id,
        speechId: message.id,
        fallbackText: null,
        speechSource: message.speechSource ?? null,
        fallbackSpeechSeq: null,
      };
    }
    case 'degraded': {
      const isDraft = base.phase === 'thinking' || base.phase === 'speaking';
      const keepSpeechId =
        message.speechSeq !== undefined
          ? message.speechSeq
          : base.phase === 'done' &&
              base.seat === message.seat &&
              (message.fallbackText === undefined || base.text === message.fallbackText)
            ? base.speechId
            : null;
      return markUnstable(
        {
          ...base,
          phase: 'degraded',
          seat: message.seat,
          ...(isDraft ? { text: '', firstDeltaAt: null, sawThinking: false } : {}),
          lastId: message.id,
          speechId: keepSpeechId,
          latestFallback: message,
          fallbackText: message.fallbackText ?? null,
          speechSource:
            message.speechSeq !== undefined ? 'system' : isDraft ? null : base.speechSource,
          fallbackSpeechSeq: message.speechSeq ?? null,
        },
        message.consecutive ?? 0,
      );
    }
  }
}

/**
 * 按服务端已提交的权威投影版本清理过期草稿（过麦直跳、改选跳过、阶段推进）。
 *
 * - `committedVersion` 严格单调不减，过期轮询不会倒退版本或误清更新的草稿；
 * - 只清理 `thinking` / `speaking` 未定稿草稿，保留 `done` / `degraded` / `warned` / `lastId`。
 */
export function reconcileStreamWithVersion(state: StreamState, version: number): StreamState {
  if (!Number.isSafeInteger(version) || version < 0) return state;
  const committedVersion = Math.max(state.committedVersion, version);
  const isDraft = state.phase === 'thinking' || state.phase === 'speaking';
  const draftId = state.speechId ?? state.lastId;
  const expiredDraft = isDraft && draftId !== null && draftId <= committedVersion;
  if (!expiredDraft) {
    return committedVersion === state.committedVersion ? state : { ...state, committedVersion };
  }
  return {
    ...clearDraftFields(state),
    committedVersion,
  };
}

/**
 * 快照恢复并重新订阅就绪后，交接业务版本与流序号，清除 `error` 提示并保留 `warned`。
 */
export function markStreamSynced(
  state: StreamState,
  cursor: { version: number; streamSeq: number },
): StreamState {
  let next = reconcileStreamWithVersion(state, cursor.version);
  const validSeq =
    Number.isSafeInteger(cursor.streamSeq) && cursor.streamSeq >= 0 ? cursor.streamSeq : null;
  const lastId =
    validSeq === null
      ? next.lastId
      : next.lastId === null
        ? validSeq
        : Math.max(next.lastId, validSeq);
  if (next.phase === 'error') {
    next = {
      ...next,
      phase: 'idle',
      errorMessage: null,
      resumeAfter: null,
      lastId,
    };
  } else if (lastId !== next.lastId || next.errorMessage !== null || next.resumeAfter !== null) {
    next = {
      ...next,
      errorMessage: null,
      resumeAfter: null,
      lastId,
    };
  }
  return next;
}

/** 连续降级的提示：第 3 次之后置位，只提示一次（AC-12 的 UI 侧）。 */
export function markUnstable(state: StreamState, consecutive: number): StreamState {
  if (consecutive < 3 || state.warned) return state;
  return { ...state, warned: true };
}

/** 重连时要带的 `Last-Event-ID`。 */
export function lastEventId(state: StreamState): number | null {
  return state.lastId;
}
