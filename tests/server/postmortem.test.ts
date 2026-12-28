import { describe, expect, it } from 'vitest';

import type { ReplaySnapshot } from '@shared/replay';
import { answerPostmortem } from '@server/postmortem';

const snapshot = {
  gameId: 'g',
  seed: 1,
  finishedAt: 0,
  result: 'good',
  winCondition: 'all-wolves-dead',
  timeline: [{ seq: 1, day: 1, phase: 'DAY_VOTE', text: '1 号投 2 号' }],
  seats: [
    {
      seat: 1,
      role: 'villager',
      roleLabel: '村民',
      personaId: null,
      personaLabel: null,
      alive: true,
    },
    { seat: 2, role: 'wolf', roleLabel: '狼人', personaId: null, personaLabel: null, alive: false },
  ],
  thoughts: [],
  degraded: [],
} as unknown as ReplaySnapshot;

const configEnv = { DEEPSEEK_API_KEY: 'test' };

describe('RFC-023 · 赛后拷问模型调用', () => {
  it('同轮提问和回答只公开中文，日语按真正的发言人关联', async () => {
    const pairs: unknown[] = [];
    const save = (...args: unknown[]) => {
      pairs.push(args);
    };
    const questions = await answerPostmortem(
      snapshot,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      async (config) => {
        expect(config.maxOutputTokens).toBe(61440);
        expect(config.timeoutMs).toBe(90000);
        return '[{"target":2,"question":"怎么了？","speechJa":"どうしたの？"}]';
      },
      save,
    );
    const answer = await answerPostmortem(
      snapshot,
      { kind: 'answer', seat: 1, target: 2, question: '怎么了？', history: [] },
      configEnv,
      async () => '{"text":"没事。","speechJa":"なんでもない。"}',
      save,
    );
    expect(questions).toEqual({
      kind: 'questions',
      questions: [{ target: 2, question: '怎么了？' }],
    });
    expect(answer).toEqual({ kind: 'answer', text: '没事。' });
    expect(pairs).toEqual([
      [1, '怎么了？', 'どうしたの？'],
      [2, '没事。', 'なんでもない。'],
    ]);
  });
  it('questions 解析为合法目标', async () => {
    const calls: string[] = [];
    const complete = async (_config: unknown, messages: { content: string }[]) => {
      calls.push(messages[messages.length - 1]?.content ?? '');
      return '[{"target":2,"question":"你为什么投我？"}]';
    };
    const result = await answerPostmortem(
      snapshot,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      complete as never,
    );
    expect(result).toEqual({
      kind: 'questions',
      questions: [{ target: 2, question: '你为什么投我？' }],
    });
    expect(calls[0]).toContain('你现在是 1 号（村民）');
  });

  it('answer 以被问者身份回答，并明确知道双方身份', async () => {
    const calls: { role: string; content: string }[][] = [];
    const complete = async (_config: unknown, messages: { role: string; content: string }[]) => {
      calls.push(messages);
      return '因为我判断错了。';
    };
    const result = await answerPostmortem(
      snapshot,
      { kind: 'answer', seat: 1, target: 2, question: '为什么？', history: [] },
      configEnv,
      complete as never,
    );
    expect(calls[0]?.[0]?.content).toContain('你的座位：2 号（狼人）');
    expect(calls[0]?.[0]?.content).toContain('1 号（村民）的拷问');
    expect(calls[0]?.[0]?.content).toContain('女巫任何一晚都不能自救，首夜也不例外');
    expect(calls[0]?.[1]?.content).toContain('你现在是 2 号（狼人）');
    expect(result).toEqual({ kind: 'answer', text: '因为我判断错了。' });
  });

  it('vote 只返回候选座位', async () => {
    const result = await answerPostmortem(
      snapshot,
      { kind: 'vote', seat: 1, candidates: [1, 2], history: [] },
      configEnv,
      (async () => '2') as never,
    );
    expect(result).toEqual({ kind: 'vote', target: 2 });
  });
});

describe('RFC-023 · 输的一方先分自己阵营的锅', () => {
  const four = {
    ...snapshot,
    result: 'wolf',
    seats: [
      {
        seat: 1,
        role: 'villager',
        roleLabel: '村民',
        personaId: null,
        personaLabel: null,
        alive: true,
      },
      {
        seat: 2,
        role: 'villager',
        roleLabel: '村民',
        personaId: null,
        personaLabel: null,
        alive: true,
      },
      {
        seat: 3,
        role: 'wolf',
        roleLabel: '狼人',
        personaId: null,
        personaLabel: null,
        alive: true,
      },
      {
        seat: 4,
        role: 'wolf',
        roleLabel: '狼人',
        personaId: null,
        personaLabel: null,
        alive: false,
      },
    ],
  } as unknown as ReplaySnapshot;

  it('好人输了时，AI 拷问不会把正常悍跳的狼人列为责任目标', async () => {
    const prompts: string[] = [];
    const result = await answerPostmortem(
      four,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      (async (_config: unknown, messages: { content: string }[]) => {
        prompts.push(messages[messages.length - 1]?.content ?? '');
        return '[{"target":3,"question":"你为什么要悍跳？"}]';
      }) as never,
    );
    expect(result).toEqual({ kind: 'questions', questions: [] });
    expect(prompts[0]).toContain('狼人悍跳');
    expect(prompts[0]).not.toContain('${ROLE_LABELS.wolf}');
  });

  it('好人输了时，AI 的责任票落在好人阵营内（可投自己）', async () => {
    const result = await answerPostmortem(
      four,
      { kind: 'vote', seat: 1, candidates: [1, 2, 3], history: [] },
      configEnv,
      (async () => '3') as never,
    );
    expect(result).toEqual({ kind: 'vote', target: 1 });
  });
});

describe('RFC-023 · AI 一轮最多问 2 个目标（0～2）', () => {
  const nine = {
    ...snapshot,
    seats: Array.from({ length: 9 }, (_, index) => ({
      seat: index + 1,
      role: index === 1 ? 'wolf' : 'villager',
      roleLabel: index === 1 ? '狼人' : '村民',
      personaId: null,
      personaLabel: null,
      alive: true,
    })),
  } as unknown as ReplaySnapshot;

  it('模型返回 0 个目标时解析为空数组', async () => {
    const result = await answerPostmortem(
      nine,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      (async () => '[]') as never,
    );
    expect(result).toEqual({ kind: 'questions', questions: [] });
  });

  it('模型返回 2 个合法目标时全部保留', async () => {
    const result = await answerPostmortem(
      nine,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      (async () =>
        '[{"target":2,"question":"你为什么投我？"},{"target":3,"question":"你为什么不投 2 号？"}]') as never,
    );
    expect(result).toEqual({
      kind: 'questions',
      questions: [
        { target: 2, question: '你为什么投我？' },
        { target: 3, question: '你为什么不投 2 号？' },
      ],
    });
  });

  it('模型返回 3 个合法目标时只保留前 2 个（上限锁）', async () => {
    const result = await answerPostmortem(
      nine,
      { kind: 'questions', seat: 1, history: [] },
      configEnv,
      (async () =>
        '[{"target":2,"question":"一"},{"target":3,"question":"二"},{"target":4,"question":"三"}]') as never,
    );
    expect(result).toEqual({
      kind: 'questions',
      questions: [
        { target: 2, question: '一' },
        { target: 3, question: '二' },
      ],
    });
  });
});

describe('RFC-023 · 模型调用的 CallMeta 上下文', () => {
  it('answer 调用把被问者座位、gameId 与 POSTMORTEM 阶段交给 completeText', async () => {
    const contexts: unknown[] = [];
    const complete = async (_config: unknown, _messages: unknown, context: unknown) => {
      contexts.push(context);
      return '回答';
    };
    await answerPostmortem(
      snapshot,
      { kind: 'answer', seat: 1, target: 2, question: '为什么？', history: [] },
      configEnv,
      complete as never,
    );
    expect(contexts[0]).toMatchObject({
      gameId: 'g',
      seat: 2,
      phase: 'POSTMORTEM',
      seq: 1,
      day: 1,
    });
  });
});
