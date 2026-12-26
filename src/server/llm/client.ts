import type { ProjectedContext } from '@shared/project';

import { styleOf } from '@engine/personas';
import { logGame } from '../diagnostics';
import type { LlmConfig } from './config';
import { DecisionLog, type DecisionKey } from './decision-log';
import { HARD_TIMEOUT_MS } from './degrade';
import type { CallMeta, CallMetaSink } from './meta';
import { DecisionSchema, type Decision } from './schema';
import { buildSystemPrompt, buildUserMessage, wolfClock } from './prompts/base';
import { LlmError } from './request-error';
import { runRequest } from './request';

export { LlmError, RETRYABLE, mapError } from './request-error';
export { extractSpeechIncrement } from './speech-increment';

/** 唯一的模型端点，赛后文本与决策共用（RFC-006 AC-1）。 */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

export interface LlmDeps {
  config: LlmConfig;
  /** 测试注入假 fetch；生产不传，走全局。 */
  fetchImpl?: typeof fetch;
  metaLog?: CallMetaSink;
  /** 决策轮次去重（AC-6）：同一 `(gameId, seq, seat)` 至多一条 action。 */
  decisionLog?: DecisionLog;
}

export interface DecideInput {
  gameId: string;
  seq: number;
  ctx: ProjectedContext;
  /** 本轮固定的绝对截止时间（毫秒），动作被拒后重选也沿用。 */
  deadlineAt?: number;
  /** 阶段时限与单次请求的预算分开。狼聊还需跟随真人计时的暂停和恢复。 */
  phaseDeadlineAt?: number;
  wolfChat?: WolfChatContext;
  /** 本轮第几次选动作，与同次调用内的 HTTP 重试分开计数。 */
  selection?: number;
  /** 人格 id（RFC-009）：决定风格段与 `maxOutputTokens`。 */
  personaId?: string | null;
  /** 对局模式决定胜利条件的措辞，不能写死。 */
  mode: 'slaughter-side' | 'slaughter-all';
  /** 上一次动作被拒绝的原因，回喂给模型重试。 */
  feedback?: string;
  /** 额外指令（例如「现在明确回答是否准备」）。 */
  instruction?: string;
  /** 外部取消信号：新的调用会取消同一席位尚未完成的旧调用。 */
  signal?: AbortSignal;
  /** 白天发言：每收到一段 speech 文本就回调一次（token 级流式）。 */
  onDelta?: (text: string) => void;
  onRetry?: () => void;
}

export interface WolfChatContext {
  requireOpinion: boolean;
  remainingMs: () => number;
  /** 由模型入口标记。只有实际调用 fetch 才算发出，重试不重置。 */
  sent?: boolean;
  /** 由模型入口标记。动作映射被拒过即置位，超时或取消时不丢失。 */
  mappingRejected?: boolean;
  /** 仅供服务端在狼聊写入中断后核实原模型时限。 */
  deadlineAt?: number;
}

export interface DecideResult {
  decision: Decision;
  meta: CallMeta;
}

/** 同一决策已开始或已完成时，拒绝重复调用。 */
export type DecideOutcome = DecideResult | { duplicate: true };

/** 生成一次结构化决策。所有重试共享最早的绝对截止点。 */
export async function decide(deps: LlmDeps, input: DecideInput): Promise<DecideOutcome> {
  const key: DecisionKey = { gameId: input.gameId, seq: input.seq, seat: input.ctx.self.seat };
  const invoke = (onSend?: () => void) => decideOnce(deps, input, key, onSend);
  return deps.decisionLog ? deps.decisionLog.run(key, invoke) : invoke();
}

async function decideOnce(
  deps: LlmDeps,
  input: DecideInput,
  key: DecisionKey,
  onSend?: () => void,
): Promise<DecideResult> {
  const { config } = deps;
  const deadlineAt = Math.min(
    input.deadlineAt ?? Infinity,
    Date.now() + Math.min(config.timeoutMs, HARD_TIMEOUT_MS),
  );

  const gamePrompt = {
    role: 'user' as const,
    content: buildUserMessage(input.ctx, input.wolfChat?.requireOpinion),
  };
  const messages: {
    role: 'system' | 'user' | 'assistant';
    content: string;
  }[] = [
    {
      role: 'system',
      content: buildSystemPrompt({ personaId: input.personaId ?? null, mode: input.mode }),
    },
    gamePrompt,
  ];
  if (input.instruction !== undefined) {
    messages.push({ role: 'user', content: input.instruction });
  }
  if (input.feedback !== undefined) {
    messages.push({
      role: 'user',
      content: `你上一次的 action 被拒绝：${input.feedback}。请换一个合法动作，仍然只返回 JSON。`,
    });
  }

  logGame(input.gameId, 'llm-prompt', {
    seat: input.ctx.self.seat,
    phase: input.ctx.phase,
    day: input.ctx.day,
    messages,
  });

  const { value: decision, meta } = await runRequest({
    config,
    baseURL: DEEPSEEK_BASE_URL,
    fetchImpl: deps.fetchImpl,
    metaLog: deps.metaLog,
    context: {
      ...key,
      day: input.ctx.day,
      phase: input.ctx.phase,
      selection: input.selection ?? 1,
    },
    deadlineAt,
    signal: input.signal,
    // 每次尝试从同一段原始提示生成新倒计时，保留后续追加的校验反馈。
    messages() {
      const remainingMs =
        input.wolfChat?.remainingMs() ?? (input.phaseDeadlineAt ?? Infinity) - Date.now();
      const clock = wolfClock(input.ctx, remainingMs);
      if (clock === undefined) return messages;
      return messages.map((message) =>
        message === gamePrompt ? { ...message, content: `${message.content}\n${clock}` } : message,
      );
    },
    onSend() {
      if (input.wolfChat) input.wolfChat.sent = true;
      onSend?.();
    },
    onDelta: input.onDelta,
    onRetry: input.onRetry,
    maxTokens: (attempt) => maxTokensFor(config, input.personaId ?? null) * (attempt === 1 ? 1 : 2),
    parse(content) {
      const raw = safeJson(content);
      const parsed = DecisionSchema.safeParse(normalizeDecision(raw));
      if (parsed.success) return parsed.data;

      // 仅在本次调用的重试消息中回喂校验信息，错误与元数据只带类别。
      const detail =
        raw === undefined
          ? 'JSON 解析失败'
          : parsed.error.issues
              .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
              .join('; ');
      messages.push({ role: 'assistant', content });
      messages.push({
        role: 'user',
        content: `上面的回答不符合格式要求：${detail}。请只返回符合要求的 JSON。`,
      });
      throw new LlmError(raw === undefined ? 'PARSE_ERROR' : 'SCHEMA_ERROR');
    },
  });
  return { decision, meta };
}

/**
 * 输出上限：以配置为基线，按人格的 `verbosity` 缩放。
 *
 * 没有性格（玩家席位 / 未分配）时用配置值。
 */
function maxTokensFor(config: LlmConfig, personaId: string | null): number {
  if (personaId === null) return config.maxOutputTokens;
  const style = styleOf(personaId);
  const factor = style.targetSentences / 2; // 1 档 → 0.5，2 档 → 1，3 档 → 1.5
  // 低 verbosity 人格不能把预算压到 2048：思维链会先吃掉全部 token，
  // 结果只剩空正文，最终降级成「我先过」这类脚本发言。
  const floor = config.maxOutputTokens >= 4096 ? 4096 : 120;
  return Math.max(floor, Math.round(config.maxOutputTokens * factor));
}

/** 归一化模型常见的 null / 字符串数字 / 大写动作，避免整条决策作废。 */
function normalizeDecision(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  if (typeof copy['action'] === 'string') {
    copy['action'] = copy['action'].trim().toLowerCase();
  }
  if (typeof copy['target'] === 'string' && /^\d+$/.test(copy['target'].trim())) {
    copy['target'] = Number(copy['target']);
  }
  for (const key of ['target', 'speech', 'claim', 'reason']) {
    if (copy[key] === null) delete copy[key];
  }
  if (typeof copy['reason'] === 'string') copy['reason'] = copy['reason'].slice(0, 200);
  if (copy['claim'] !== null && typeof copy['claim'] === 'object') {
    const claim = { ...(copy['claim'] as Record<string, unknown>) };
    for (const key of ['role', 'checks', 'accuses']) {
      if (claim[key] === null) delete claim[key];
    }
    // claim 只是展示用的附带信息；格式不对时丢掉它，不让整条行动失败。
    if (!DecisionSchema.shape.claim.safeParse(claim).success) delete copy['claim'];
    else copy['claim'] = claim;
  }
  return copy;
}

/** 解析 JSON；容忍模型常见的 ```json 代码块和前后解释文字。 */
function safeJson(content: string): unknown {
  const candidates = [content];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(content);
  if (fenced?.[1] !== undefined) candidates.push(fenced[1]);
  const first = content.indexOf('{');
  const last = content.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(content.slice(first, last + 1));

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 继续尝试下一个候选。
    }
  }
  return undefined;
}
