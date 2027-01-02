import { DELIVERY_PROMPT } from './prompts/character';
import { tableNotes, visibleTurns } from './prompts/table';
import { CHINESE_MONOLOGUE, MONOLOGUE_PROMPT, competitionTurn } from './prompts/studio';
import OpenAI from 'openai';
import { Agent } from 'undici';

import type { ProjectedContext } from '@shared/project';

import { STUDIO_TIMEOUT_MS, type LlmConfig } from './config';
import { styleOf } from '@engine/personas';
import { DecisionLog, type DecisionKey } from './decision-log';
import { tokenStats, type CallMeta, type CallMetaSink } from './meta';
import { DecisionSchema, type Decision } from './schema';
import { BILINGUAL_DECISION } from './prompts/japanese';
import { buildSystemPrompt, buildUserMessage, decisionContract } from './prompts/base';
import { logGame } from '../diagnostics';
import { extractSpeechIncrement } from './speech-increment';

export { extractSpeechIncrement } from './speech-increment';
/**
 * 模型客户端（RFC-006 §2.1 / §4）。
 *
 * **`api.deepseek.com` 只出现在这个文件里**（AC-1）：除它之外任何地方出现这个字面量，
 * 都意味着有一条绕过统一的调用路径。
 *
 * 三条来自评审史的硬约束：
 * 1. 错误信息**不含响应体原文**（SEC-7）——响应体里可能带着整段提示词或密钥回显；
 * 2. 只有**可重试**的错误才重试：超时、网络、429、5xx、格式校验失败；参数错误不重试；
 * 3. 格式校验失败时**把校验错误回喂**，否则第二次会原样再错一次。
 */

/** **唯一**出现模型端点的地方（AC-1）。 */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

export class LlmError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
  }
}

/** 可重试的错误码。 */
export const RETRYABLE = new Set(['NETWORK', 'RATE_LIMITED', 'SERVER_ERROR', 'INVALID_OUTPUT']);

// Node 的默认 fetch 在等待响应头或后续数据 300 秒后会先于 SDK 超时。
// 仅视频局使用此连接池。整轮截止时间（含重试）和用户取消仍由 requestSignal 控制。
const studioDispatcher = new Agent({
  headersTimeout: STUDIO_TIMEOUT_MS,
  bodyTimeout: STUDIO_TIMEOUT_MS,
});

/** 局内和赛后只共用这一种 Chat Completions 调用。禁止 SDK 隐式重试和重定向。 */
export function modelClient(config: LlmConfig, fetchImpl?: typeof fetch) {
  return (
    config.local ??
    new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.compatible?.baseURL ?? DEEPSEEK_BASE_URL,
      ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
      maxRetries: 0,
      timeout: config.timeoutMs,
      logLevel: 'off',
      organization: null,
      project: null,
      adminAPIKey: null,
      webhookSecret: null,
      fetchOptions: {
        redirect: 'error',
        ...(config.studio ? { dispatcher: studioDispatcher } : {}),
      },
    })
  );
}

export function requestOptions(config: LlmConfig, tokens: number) {
  const route = config.compatible;
  const temperature = route ? route.temperature : config.temperature;
  const effort = route?.selection.effort;
  return {
    model: config.model,
    ...(temperature === undefined ? {} : { temperature }),
    ...(effort ? { reasoning_effort: effort } : {}),
    ...(config.studio ? {} : { max_tokens: tokens }),
  };
}

export function routeMeta(config: LlmConfig) {
  if (!config.compatible) return {};
  const { channel, effort } = config.compatible.selection;
  return { channel, ...(effort ? { effort } : {}) };
}

/** 只记录服务器认可的实际型号。平台回错型号或未提供时终止，禁止冒名参赛。 */
export function checkedModel(
  config: LlmConfig,
  returned: unknown,
): Pick<CallMeta, 'returnedModel'> {
  if (!config.compatible) return {};
  if (returned !== config.model) throw new LlmError('MODEL_MISMATCH', '响应型号与选手不一致');
  return { returnedModel: config.model };
}

export function requestSignal(config: LlmConfig, remainingMs: number, signal?: AbortSignal) {
  const sources = [AbortSignal.timeout(remainingMs)];
  if (signal) sources.push(signal);
  if (config.studio) sources.push(config.studio.signal);
  return AbortSignal.any(sources);
}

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
  /** 人格 id（RFC-009）：决定风格段与 `maxOutputTokens`。 */
  personaId?: string | null;
  bilingual?: boolean;
  /** 对局模式决定胜利条件的措辞，不能写死。 */
  mode: 'slaughter-side' | 'slaughter-all';
  /** 上一次动作被拒绝的原因，回喂给模型重试。 */
  feedback?: string;
  /** 额外指令（例如「现在明确回答是否准备」）。 */
  instruction?: string;
  /** 外部取消信号：新的调用会取消同一席位尚未完成的旧调用。 */
  signal?: AbortSignal;
  beforeRequest?: () => Promise<void>;
  /** 白天发言：每收到一段 speech 文本就回调一次（token 级流式）。 */
  onDelta?: (text: string) => void;
}

export interface DecideResult {
  decision: Decision;
  meta: CallMeta;
}

/** 同一决策轮次已产出过 action 时返回它，而不是再产一条。 */
export type DecideOutcome = DecideResult | { duplicate: true };

function statusToCode(status: number): string {
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'SERVER_ERROR';
  return 'BAD_REQUEST';
}

/**
 * 发一次调用并解析成决策。
 *
 * `attempt` 从 1 开始；每次尝试单独产出一条 `CallMeta`（AC-12）——重试的两次是两次调用，
 * 元数据要能看出「第一次失败了」。
 */
export async function decide(deps: LlmDeps, input: DecideInput): Promise<DecideOutcome> {
  const { config } = deps;

  // AC-6：同一轮次（同一 seq、同一席位）只允许一条 action。重试不产生第二条。
  const key: DecisionKey = { gameId: input.gameId, seq: input.seq, seat: input.ctx.self.seat };
  if (deps.decisionLog !== undefined && deps.decisionLog.has(key)) {
    return { duplicate: true };
  }
  const client = modelClient(config, deps.fetchImpl);
  const table = config.studio?.table;
  const notes = table
    ? tableNotes(table, input.bilingual ? 'line' : 'thought', visibleTurns(input.ctx))
    : '';

  const messages: {
    role: 'system' | 'user' | 'assistant';
    content: string;
  }[] = [
    {
      role: 'system',
      content:
        buildSystemPrompt({
          personaId: input.personaId ?? null,
          studio: !!config.studio,
          ...(config.studio?.family ? { family: config.studio.family } : {}),
          mode: input.mode,
          ...(input.ctx.self.characterId ? { characterId: input.ctx.self.characterId } : {}),
        }) +
        (config.studio?.family
          ? '\n' + CHINESE_MONOLOGUE + '\n' + DELIVERY_PROMPT
          : (input.bilingual ? '\n' + BILINGUAL_DECISION : '') +
            (config.studio ? '\n' + MONOLOGUE_PROMPT : '')),
    },
    {
      role: 'user',
      content: notes + buildUserMessage(input.ctx, !!config.studio, !!config.compatible),
    },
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

  if (config.compatible) {
    const last = messages.at(-1);
    if (last && config.studio?.family) last.content += '\n' + competitionTurn(input.ctx);
    if (last) last.content += '\n' + decisionContract(input.ctx);
  }
  if (!config.studio)
    logGame(input.gameId, 'llm-prompt', {
      seat: input.ctx.self.seat,
      phase: input.ctx.phase,
      day: input.ctx.day,
      messages,
    });

  let lastError: LlmError | undefined;
  // NFR-1：`timeoutMs` 是**整轮的总预算**（含重试），不是每次尝试各给一份。
  // 以前超时也被重试：默认 30s + 30s，最坏 60 秒才降级（C-270）。
  const deadlineAt = Date.now() + config.timeoutMs;

  for (let attempt = 1; attempt <= 1 + config.maxRetries; attempt += 1) {
    if (input.beforeRequest) await input.beforeRequest();
    if (input.signal?.aborted) break;
    config.studio?.signal.throwIfAborted();
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      lastError = new LlmError('TIMEOUT', '调用超时');
      break;
    }
    config.studio?.beforeRequest();
    const startedAt = Date.now();
    const base = {
      gameId: input.gameId,
      seat: input.ctx.self.seat,
      seq: input.seq,
      day: input.ctx.day,
      phase: input.ctx.phase,
      model: config.model,
      ...routeMeta(config),
      thinking: config.thinking,
      attempt,
    };

    let tokens = tokenStats();
    let verified: Pick<CallMeta, 'returnedModel'> = {};
    try {
      const signal = requestSignal(config, remainingMs, input.signal);
      const streamThis = !config.compatible && input.onDelta !== undefined && attempt === 1;
      const tokenBudget = maxTokensFor(config, input.personaId ?? null) * (attempt === 1 ? 1 : 2);

      let content = '';

      if ('run' in client) {
        const tracker = { emitted: 0 };
        let draft = '';
        const local = await client.run({
          seat: input.ctx.self.seat,
          task: config.studio ? 'scene' : 'decision',
          system: messages[0]?.content ?? '',
          data: messages.slice(1).map((m) => m.content),
          signal,
          delta: (part) => {
            if (!streamThis) return;
            draft += part;
            const addition = extractSpeechIncrement(draft, tracker);
            if (addition && !signal.aborted) input.onDelta?.(addition);
          },
        });
        tokens = tokenStats(local.usage);
        content = local.content;
      } else if (streamThis) {
        const stream = await client.chat.completions.create(
          {
            ...requestOptions(config, tokenBudget),
            messages,
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal },
        );
        const tracker = { emitted: 0 };
        for await (const chunk of stream) {
          verified = checkedModel(config, chunk.model);
          const piece = chunk.choices[0]?.delta?.content ?? '';
          if (piece !== '') {
            content += piece;
            const addition = extractSpeechIncrement(content, tracker);
            if (addition !== '') input.onDelta?.(addition);
          }
          if (chunk.usage !== undefined && chunk.usage !== null) tokens = tokenStats(chunk.usage);
        }
      } else {
        const response = await client.chat.completions.create(
          {
            ...requestOptions(config, tokenBudget),
            messages,
          },
          { signal },
        );
        tokens = tokenStats(response.usage);
        verified = checkedModel(config, response.model);
        content = response.choices?.[0]?.message?.content ?? '';
      }

      if (config.compatible && !verified.returnedModel)
        throw new LlmError('MODEL_MISMATCH', '响应缺少型号');
      if (typeof content !== 'string' || (config.compatible && content.includes(config.apiKey))) {
        throw new LlmError('INVALID_OUTPUT', '响应正文无效');
      }
      if (config.compatible) content = compatibleText(content);
      if (content.trim() === '') {
        console.warn('[llm] 模型返回空正文', {
          seat: input.ctx.self.seat,
          phase: input.ctx.phase,
          maxTokens: config.studio ? undefined : maxTokensFor(config, input.personaId ?? null),
        });
      }
      const parsed = DecisionSchema.safeParse(
        normalizeDecision(safeJson(content), !!config.compatible),
      );

      if (!parsed.success) {
        const detail = parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; ');
        lastError = new LlmError('INVALID_OUTPUT', '模型返回的格式不符合契约');
        console.warn('[llm] 模型输出不符合契约', {
          seat: input.ctx.self.seat,
          phase: input.ctx.phase,
          ...(config.compatible
            ? { issues: parsed.error.issues.map((issue) => [issue.path[0] ?? 'JSON', issue.code]) }
            : { detail }),
        });
        deps.metaLog?.record({
          ...base,
          ...verified,
          ...tokens,
          latencyMs: Date.now() - startedAt,
          ok: false,
          errorCode: 'INVALID_OUTPUT',
        });

        // 回喂校验错误：不喂的话第二次会原样再错一次。
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'user',
          content: `上面的回答不符合格式要求：${detail}。请只返回符合要求的 JSON。`,
        });
        continue;
      }

      const meta: CallMeta = {
        ...base,
        ...verified,
        ...tokens,
        latencyMs: Date.now() - startedAt,
        ok: true,
      };
      deps.metaLog?.record(meta);

      deps.decisionLog?.claim(key);
      return { decision: parsed.data, meta };
    } catch (error) {
      const mapped = mapError(error);
      lastError = mapped;
      deps.metaLog?.record({
        ...base,
        ...verified,
        ...tokens,
        latencyMs: Date.now() - startedAt,
        ok: false,
        errorCode: mapped.code,
      });

      // 超时耗尽的是整轮预算，不再重试；其它可重试错误也必须在预算内再试。
      if (!RETRYABLE.has(mapped.code) || deadlineAt - Date.now() <= 0) break;
    }
  }

  throw lastError ?? new LlmError('UNKNOWN', '调用失败且没有错误信息');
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
function normalizeDecision(raw: unknown, compatible: boolean): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  if (typeof copy['action'] === 'string') {
    copy['action'] = copy['action'].trim().toLowerCase();
  }
  if (typeof copy['target'] === 'string') {
    const seat = (compatible ? /^(\d+)(?:\s*号)?$/ : /^(\d+)$/).exec(copy['target'].trim());
    if (seat) copy['target'] = Number(seat[1]);
  }
  for (const key of ['target', 'speech', 'claim', 'reason', 'direction']) {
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

/** 有些兼容服务把思考段放在正文前面。只接受明确闭合的前缀，绝不把它传给玩家或下一轮。 */
export function compatibleText(value: string) {
  const text = value.trim().replace(/^<(think|thinking)>[\s\S]*?<\/\1>\s*/i, '');
  if (!text || /<\/?think(?:ing)?>/i.test(text))
    throw new LlmError('INVALID_OUTPUT', '响应缺少独立正文');
  return /^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i.exec(text)?.[1]?.trim() ?? text;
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

/**
 * 把任意错误映射成**脱敏**的 `LlmError`。
 *
 * 只保留状态码与错误类别：响应体原文可能包含提示词全文、甚至密钥回显（SEC-7）。
 */
export function mapError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;

  // 顺序有讲究：SDK 把「超时」包成 `APIConnectionTimeoutError`（属于连接错误的一种），
  // 先判连接错误会把超时误归成 NETWORK，重试分类与日志都会跟着错。
  // 真实超时路径：我们传的是 `AbortSignal.timeout`，SDK 会把它表现成
  // `APIUserAbortError`（`APIError` 的子类、`status` 未定义），原始原因挂在 `cause` 上。
  // 不单独识别它，超时就会被归成 500 → SERVER_ERROR（C-55）。
  if (error instanceof OpenAI.APIUserAbortError) {
    const cause = (error as { cause?: { name?: string } }).cause;
    return cause?.name === 'TimeoutError'
      ? new LlmError('TIMEOUT', '调用超时')
      : new LlmError('ABORTED', '调用被取消');
  }

  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new LlmError('TIMEOUT', '调用超时');
  }

  if (error instanceof OpenAI.APIConnectionError) {
    return new LlmError('NETWORK', '网络错误');
  }

  if (error instanceof OpenAI.APIError) {
    return new LlmError(statusToCode(error.status ?? 500), `模型服务返回 ${String(error.status)}`);
  }

  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return new LlmError('TIMEOUT', '调用超时');
  }

  return new LlmError('NETWORK', '网络错误');
}
