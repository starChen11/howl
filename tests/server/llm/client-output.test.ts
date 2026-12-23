import { describe, expect, it } from 'vitest';

import { decide, extractSpeechIncrement } from '@server/llm/client';
import { CONFIG, CTX, chatResponse } from './client-fixture';

describe('B4 · 301 字发言在 decide 层被截断（不是被拒）', () => {
  it('模型返回 301 字发言 → schema 通过（不拒绝）', async () => {
    const fetchImpl = (async () =>
      chatResponse({
        id: 'x',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: JSON.stringify({
                action: 'speak',
                speech: 'x'.repeat(301),
                reason: '说完了',
              }),
            },
          },
        ],
        usage: {},
      })) as unknown as typeof fetch;

    const outcome = await decide(
      { config: CONFIG, fetchImpl },
      {
        gameId: 'g',
        seq: 1,
        ctx: { ...CTX, phase: 'DAY_SPEECH', pending: 'speak' },
        mode: 'slaughter-side',
      },
    );
    if ('duplicate' in outcome) throw new Error('不应被判为重复');

    // schema 层不再拒绝长发言
    expect(outcome.decision.speech).toHaveLength(301);
  });
});

describe('token 级流式发言', () => {
  it('extractSpeechIncrement 逐段解码 speech，不重复也不提前吐出未完成的转义', () => {
    const state = { emitted: 0 };
    expect(extractSpeechIncrement('{"action":"speak","speech":"你', state)).toBe('你');
    expect(extractSpeechIncrement('{"action":"speak","speech":"你好', state)).toBe('好');
    expect(extractSpeechIncrement('{"action":"speak","speech":"你好\\n世界', state)).toBe('\n世界');
    expect(extractSpeechIncrement('{"action":"speak","speech":"你好\\n世界"', state)).toBe('');
  });

  it('decide 在提供 onDelta 时用 stream:true，并按 speech 字段回调', async () => {
    const parts = ['{"action":"speak","reason":"测试","speech":"你', '好，世界"}'];
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const part of parts) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                id: 'x',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'm',
                choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
              })}\n\n`,
            ),
          );
        }
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              id: 'x',
              object: 'chat.completion.chunk',
              created: 1,
              model: 'm',
              choices: [],
              usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 },
            })}\n\n`,
          ),
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchImpl = (async () =>
      new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })) as unknown as typeof fetch;

    const deltas: string[] = [];
    const result = await decide(
      { config: CONFIG, fetchImpl },
      {
        gameId: 'g',
        seq: 1,
        ctx: CTX,
        mode: 'slaughter-side',
        onDelta: (text) => deltas.push(text),
      },
    );
    if ('duplicate' in result) throw new Error('不应重复');
    expect(deltas.join('')).toBe('你好，世界');
    expect(result.decision).toEqual({ action: 'speak', reason: '测试', speech: '你好，世界' });
  });
});

describe('模型输出容错', () => {
  it('容忍 ```json 代码块和前后解释文字', async () => {
    for (const content of [
      '```json\n{"action":"speak","reason":"测试","speech":"你好"}\n```',
      '好的，这是结果：\n{"action":"speak","reason":"测试","speech":"你好"}\n希望有用。',
    ]) {
      const fetchImpl = (async () =>
        chatResponse({
          id: 'x',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        })) as unknown as typeof fetch;
      const result = await decide(
        { config: CONFIG, fetchImpl },
        { gameId: 'g', seq: 1, ctx: CTX, mode: 'slaughter-side' },
      );
      if ('duplicate' in result) throw new Error('不应重复');
      expect(result.decision.action).toBe('speak');
    }
  });

  it('reason 超过 200 字只截断，不让整条决策失败', async () => {
    const content = JSON.stringify({
      action: 'speak',
      reason: '很长的理由'.repeat(100),
      speech: '你好',
    });
    const fetchImpl = (async () =>
      chatResponse({
        id: 'x',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      })) as unknown as typeof fetch;
    const result = await decide(
      { config: CONFIG, fetchImpl },
      { gameId: 'g', seq: 1, ctx: CTX, mode: 'slaughter-side' },
    );
    if ('duplicate' in result) throw new Error('不应重复');
    expect(result.decision.reason.length).toBe(200);
  });
});

describe('无效 claim 不影响行动', () => {
  it('claim 格式错误时丢弃 claim，仍返回合法动作', async () => {
    const content = JSON.stringify({
      action: 'speak',
      reason: '测试',
      speech: '你好',
      claim: { role: 'seer', checks: [{ target: 2, result: 'good' }] },
    });
    const fetchImpl = (async () =>
      chatResponse({
        id: 'x',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      })) as unknown as typeof fetch;
    const result = await decide(
      { config: CONFIG, fetchImpl },
      { gameId: 'g', seq: 1, ctx: CTX, mode: 'slaughter-side' },
    );
    if ('duplicate' in result) throw new Error('不应重复');
    expect(result.decision.action).toBe('speak');
    expect(result.decision.claim).toBeUndefined();
  });
});
