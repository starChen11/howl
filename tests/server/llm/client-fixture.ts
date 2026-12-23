import type { LlmConfig } from '@server/llm/config';
import type { ProjectedContext } from '@shared/project';

export const CONFIG: LlmConfig = {
  apiKey: 'test-key',
  model: 'deepseek-flash',
  thinking: true,
  temperature: 0.8,
  maxOutputTokens: 800,
  timeoutMs: 50,
  maxRetries: 1,
};

export const CTX: ProjectedContext = {
  self: { seat: 3, role: 'seer', alive: true, personaId: null },
  phase: 'NIGHT_SEER',
  day: 1,
  aliveSeats: [1, 2, 3],
  deadSeats: [],
  publicEvents: [],
  privateEvents: [],
  knowledge: {
    teammates: [],
    checks: [],
    potions: { heal: 'used', poison: 'used' },
    canShoot: false,
    knownKillTarget: null,
  },
  legalTargets: [1, 2],
  pending: 'check',
};

/** 构造一个假的 OpenAI 兼容响应。 */
export function chatResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GOOD_BODY = {
  id: 'x',
  choices: [
    {
      index: 0,
      message: {
        role: 'assistant',
        content: JSON.stringify({ action: 'check', target: 1, reason: '他像狼' }),
      },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};
