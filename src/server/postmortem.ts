import { DELIVERY_PROMPT } from './llm/prompts/character';
import {
  CHINESE_TABLE,
  REVIEW_QUESTION,
  REVIEW_VOICE,
  REVIEW_ALIGN,
  STUDIO_TABLE,
} from './llm/prompts/studio';
import { optionalDelivery, type Delivery } from './delivery';
import type { LlmConfig } from './llm/config';
import { z } from 'zod';
import { tableNotes } from './llm/prompts/table';

import type { ReplaySnapshot } from '@shared/replay';
import { POSTMORTEM_VOICE_MAX_CHARS } from '@shared/postmortem';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';

import { completeText, type CompleteTextFn } from './llm/complete-text';
import { loadLlmConfig, bilingualConfig } from './llm/config';
import { JAPANESE_LINE } from './llm/prompts/japanese';
import {
  postmortemContextText,
  postmortemAnswerNote,
  postmortemAnswerPrompt,
  postmortemBlamePool,
  postmortemQuestionsPrompt,
  postmortemSpeechPrompt,
  postmortemSystemPrompt,
  postmortemVotePrompt,
} from './llm/prompts/postmortem';

export const PostmortemRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('questions'),
    seat: z.number().int().min(1).max(9),
    history: z
      .array(
        z.object({
          seat: z.number().int().min(1).max(9),
          target: z.number().int().min(1).max(9),
          question: z.string().max(500),
          answer: z.string().max(1000),
        }),
      )
      .max(60),
  }),
  z.object({
    kind: z.literal('answer'),
    seat: z.number().int().min(1).max(9),
    target: z.number().int().min(1).max(9),
    question: z.string().min(1).max(500),
    history: z
      .array(
        z.object({
          seat: z.number().int().min(1).max(9),
          target: z.number().int().min(1).max(9),
          question: z.string().max(500),
          answer: z.string().max(1000),
        }),
      )
      .max(60),
  }),
  z.object({
    kind: z.literal('vote'),
    seat: z.number().int().min(1).max(9),
    candidates: z.array(z.number().int().min(1).max(9)).min(1).max(9),
    history: z
      .array(
        z.object({
          seat: z.number().int().min(1).max(9),
          target: z.number().int().min(1).max(9),
          question: z.string().max(500),
          answer: z.string().max(1000),
        }),
      )
      .max(60),
  }),
  z.object({
    kind: z.literal('speech'),
    seat: z.number().int().min(1).max(9),
    reason: z.string().max(500),
  }),
]);

/** RFC-031：赛后语音只收公开台词与席位；voiceId / instruction 一律不从客户端读。 */
export const PostmortemVoiceRequestSchema = z.strictObject({
  seat: z.number().int().min(1).max(9),
  text: z.string().trim().min(1).max(POSTMORTEM_VOICE_MAX_CHARS),
});

type RecordLine = (seat: number, text: string, ja?: string, delivery?: Delivery) => void;
const optionalJa = z.string().trim().max(1000).optional().catch(undefined);
export const ModelAnswerSchema = z.object({
  text: z.string().trim().min(1),
  speechJa: optionalJa,
  delivery: optionalDelivery,
});

function answerLine(raw: string, seat: number, record?: RecordLine, requireObject = false): string {
  const start = raw.indexOf('{');
  // 保留仅返回中文正文的旧响应。不要将解析失败的 JSON 或日语稿展示为中文发言。
  if (requireObject && start < 0) throw new Error('复盘回答缺少结构化正文');
  if (start < 0 && !/[ぁ-んァ-ヴ]|speechJa/.test(raw)) return raw;
  const answer = ModelAnswerSchema.parse(JSON.parse(raw.slice(start, raw.lastIndexOf('}') + 1)));
  record?.(seat, answer.text, answer.speechJa, ...(answer.delivery ? [answer.delivery] : []));
  return answer.text;
}

const ModelQuestionsSchema = z.array(
  z.object({
    target: z.coerce.number().int(),
    question: z.string(),
    speechJa: optionalJa,
    delivery: optionalDelivery,
  }),
);

function parseQuestions(
  text: string,
  self: number,
  allowed: number[],
  record?: RecordLine,
): { target: number; question: string }[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const parsed = ModelQuestionsSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return [];
    return parsed.data
      .map((entry) => ({ ...entry, question: entry.question.trim() }))
      .filter(
        (entry) =>
          entry.target >= 1 &&
          entry.target <= 9 &&
          entry.target !== self &&
          allowed.includes(entry.target) &&
          entry.question !== '',
      )
      .slice(0, 2)
      .map(({ target, question, speechJa, delivery }) => {
        record?.(self, question, speechJa, ...(delivery ? [delivery] : []));
        return { target, question };
      });
  } catch {
    return [];
  }
}

/** 赛后拷问的模型调用（RFC-023）。 */
export async function answerPostmortem(
  snapshot: ReplaySnapshot,
  request: PostmortemRequest,
  env: NodeJS.ProcessEnv = process.env,
  complete: CompleteTextFn = completeText,
  record?: RecordLine,
  local?: LlmConfig,
): Promise<PostmortemResponse> {
  const base = local ?? loadLlmConfig(env);
  const family = base.studio?.family;
  const spoken = request.kind !== 'vote';
  const config = spoken ? bilingualConfig(base) : base;
  const last = snapshot.timeline[snapshot.timeline.length - 1];
  const contextFor = (seat: number) => ({
    gameId: snapshot.gameId,
    seat,
    seq: last?.seq ?? 0,
    day: last?.day ?? 0,
    phase: 'POSTMORTEM' as const,
  });
  const turns =
    'history' in request
      ? request.history.flatMap((q) => [
          { seat: q.seat, text: q.question },
          { seat: q.target, text: q.answer },
        ])
      : [];
  if (request.kind === 'answer') turns.push({ seat: request.seat, text: request.question });
  const context = postmortemContextText(snapshot, !!config.studio);
  const notes = tableNotes(config.studio?.table, spoken ? 'line' : 'judge', turns, context);
  const askModel = (seat: number, prompt: string, extra = '') =>
    complete(
      config,
      [
        {
          role: 'system',
          content:
            postmortemSystemPrompt(snapshot, seat, extra, family, !!config.studio) +
            (config.studio ? '\n' + (family ? CHINESE_TABLE : STUDIO_TABLE) : '') +
            (config.studio && (request.kind === 'answer' || request.kind === 'speech')
              ? '\n' + REVIEW_VOICE
              : '') +
            (spoken ? '\n' + (family ? DELIVERY_PROMPT : JAPANESE_LINE) : '') +
            (config.studio && spoken && !family ? '\n' + REVIEW_ALIGN : ''),
        },
        {
          role: 'user',
          content: notes + context + '\n\n' + prompt,
        },
      ],
      {
        ...contextFor(seat),
        task: request.kind,
        ...(config.studio ? { signal: config.studio.signal } : {}),
      },
    );

  if (request.kind === 'questions') {
    const pool = postmortemBlamePool(snapshot, request.seat);
    const allowed =
      pool.length === 0
        ? snapshot.seats.filter((entry) => entry.seat !== request.seat).map((entry) => entry.seat)
        : pool;
    const text = await askModel(
      request.seat,
      postmortemQuestionsPrompt(
        snapshot,
        request.seat,
        allowed,
        request.history,
        config.studio ? REVIEW_QUESTION : undefined,
        !!family,
      ),
    );
    return { kind: 'questions', questions: parseQuestions(text, request.seat, allowed, record) };
  }

  if (request.kind === 'answer') {
    const prompt = postmortemAnswerPrompt(
      snapshot,
      request.seat,
      request.target,
      request.question,
      request.history,
      !!family,
    );
    return {
      kind: 'answer',
      text: answerLine(
        await askModel(request.target, prompt, postmortemAnswerNote(snapshot, request.seat)),
        request.target,
        record,
        !!config.compatible,
      ),
    };
  }

  if (request.kind === 'vote') {
    const pool = postmortemBlamePool(snapshot, request.seat);
    const restricted = request.candidates.filter(
      (seat) => seat === request.seat || pool.length === 0 || pool.includes(seat),
    );
    const voteCandidates = restricted.length === 0 ? request.candidates : restricted;
    const text = await askModel(
      request.seat,
      postmortemVotePrompt(snapshot, request.seat, voteCandidates, request.history),
    );
    const target = Number(
      config.compatible ? text.match(/^([1-9])\s*号?$/)?.[1] : text.match(/\d+/)?.[0],
    );
    if (config.studio && !voteCandidates.includes(target)) throw new Error('复盘投票无效');
    return {
      kind: 'vote',
      target: voteCandidates.includes(target) ? target : (voteCandidates[0] ?? request.seat),
    };
  }

  return {
    kind: 'speech',
    text: answerLine(
      await askModel(request.seat, postmortemSpeechPrompt(snapshot, request.seat, !!family)),
      request.seat,
      record,
      !!config.compatible,
    ),
  };
}
