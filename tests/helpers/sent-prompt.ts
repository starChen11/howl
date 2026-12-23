import { expect } from 'vitest';
import type { ProjectedContext } from '@shared/project';
import { decide } from '@server/llm/client';
import { DEFAULT_LLM_CONFIG } from '@server/llm/config';

/** 实际走到 SDK 的请求边界，用本地响应截获整份消息，含系统提示和个人历史。 */
export async function sentPrompt(ctx: ProjectedContext): Promise<string> {
  const messages: string[] = [];
  const fetchImpl: typeof fetch = async (_request, init) => {
    const request = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    messages.push(...request.messages.map((message) => message.content));
    const content = JSON.stringify({ action: 'skip', reason: '回归样本' });
    return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content } }] });
  };
  await decide(
    { config: { ...DEFAULT_LLM_CONFIG, apiKey: 'test-key', maxRetries: 0 }, fetchImpl },
    { gameId: 'prompt-source', seq: 1, mode: 'slaughter-side', ctx, personaId: ctx.self.personaId },
  );
  expect(messages).toHaveLength(2);
  return messages.join('\n');
}
