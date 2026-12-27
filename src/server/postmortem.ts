import { z } from 'zod';

import type { ReplaySnapshot } from '@shared/replay';
import { POSTMORTEM_VOICE_MAX_CHARS } from '@shared/postmortem';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';

import { completeText, type CompleteTextFn } from './llm/complete-text';
import { loadLlmConfig } from './llm/config';
import {
  postmortemAnswerNote,
  postmortemAnswerPrompt,
  postmortemBlamePool,
  postmortemContextText,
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

const ModelQuestionsSchema = z.array(
  z.object({
    target: z.coerce.number().int(),
    question: z.string(),
  }),
);

function parseQuestions(
  text: string,
  self: number,
  allowed: number[],
): { target: number; question: string }[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const parsed = ModelQuestionsSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return [];
    return parsed.data
      .map((entry) => ({ target: entry.target, question: entry.question.trim() }))
      .filter(
        (entry) =>
          entry.target >= 1 &&
          entry.target <= 9 &&
          entry.target !== self &&
          allowed.includes(entry.target) &&
          entry.question !== '',
      )
      .slice(0, 2);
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
): Promise<PostmortemResponse> {
  const config = loadLlmConfig(env);
  const last = snapshot.timeline[snapshot.timeline.length - 1];
  const contextFor = (seat: number) => ({
    gameId: snapshot.gameId,
    seat,
    seq: last?.seq ?? 0,
    day: last?.day ?? 0,
    phase: 'POSTMORTEM' as const,
  });
  const askModel = (seat: number, prompt: string, extra = '') =>
    complete(
      config,
      [
        { role: 'system', content: postmortemSystemPrompt(snapshot, seat, extra) },
        { role: 'user', content: postmortemContextText(snapshot) },
        { role: 'user', content: prompt },
      ],
      contextFor(seat),
    );

  if (request.kind === 'questions') {
    const pool = postmortemBlamePool(snapshot, request.seat);
    const allowed =
      pool.length === 0
        ? snapshot.seats.filter((entry) => entry.seat !== request.seat).map((entry) => entry.seat)
        : pool;
    const text = await askModel(
      request.seat,
      postmortemQuestionsPrompt(snapshot, request.seat, allowed, request.history),
    );
    return { kind: 'questions', questions: parseQuestions(text, request.seat, allowed) };
  }

  if (request.kind === 'answer') {
    const prompt = postmortemAnswerPrompt(
      snapshot,
      request.seat,
      request.target,
      request.question,
      request.history,
    );
    return {
      kind: 'answer',
      text: await askModel(request.target, prompt, postmortemAnswerNote(snapshot, request.seat)),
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
    const target = Number(text.match(/\d+/)?.[0]);
    return {
      kind: 'vote',
      target: voteCandidates.includes(target) ? target : (voteCandidates[0] ?? request.seat),
    };
  }

  return {
    kind: 'speech',
    text: await askModel(request.seat, postmortemSpeechPrompt(snapshot, request.seat)),
  };
}
