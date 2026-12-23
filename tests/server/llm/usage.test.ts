import { afterEach, describe, expect, it } from 'vitest';

import { completeText } from '@server/llm/complete-text';
import { DEFAULT_LLM_CONFIG } from '@server/llm/config';
import { CallMetaLog, type CallMeta } from '@server/llm/meta';
import {
  callsOf,
  recordUsage,
  resetUsage,
  usageDetailsOf,
  usageMetaLog,
  usageOf,
} from '@server/llm/usage';

const BASE: CallMeta = {
  gameId: 'g',
  seat: 3,
  seq: 12,
  day: 2,
  phase: 'DAY_SPEECH',
  model: 'test-model',
  thinking: true,
  latencyMs: 17,
  inputTokens: 11,
  outputTokens: 4,
  cachedTokens: 0,
  attempt: 1,
  ok: true,
};

const EMPTY = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

afterEach(() => resetUsage());

describe('RFC-006 AC-3 / 12 / 23 · 服务端按尝试记账', () => {
  it('只收录白名单字段，未知错误不保留上游字符串，旧费用导出无诊断详情', () => {
    const untrusted = {
      ...BASE,
      ok: false,
      errorCode: 'RAW-ERROR',
      failure: 'RAW-FAILURE',
      prompt: 'RAW-PROMPT',
      speech: 'RAW-SPEECH',
      reasoning_content: 'RAW-THOUGHT',
      response: { message: 'RAW-BODY' },
      apiKey: 'RAW-KEY',
    } as unknown as CallMeta;
    const log = new CallMetaLog();
    log.record(untrusted);
    usageMetaLog.record(untrusted);

    const safe = { ...BASE, ok: false, errorCode: 'UNKNOWN', failure: 'UNKNOWN' };
    expect(log.all()).toStrictEqual([safe]);
    expect(callsOf('g')).toStrictEqual([safe]);
    const usage = { calls: 1, inputTokens: 11, outputTokens: 4, cachedTokens: 0 };
    expect(usageOf('g')).toStrictEqual(usage);
    expect(usageDetailsOf('g')).toStrictEqual({ ...usage, missing: EMPTY });
  });

  it('旧错误码按白名单读取，原文或原型属性均归为未知', () => {
    const log = new CallMetaLog();
    for (const errorCode of ['NETWORK', 'RAW-ERROR', 'constructor', '__proto__']) {
      log.record({ ...BASE, ok: false, errorCode });
    }
    expect(log.all().map((entry) => entry.errorCode)).toEqual([
      'NETWORK',
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
  });

  it('拒绝把另一局的尝试记入本局', () => {
    expect(() => recordUsage('other', BASE)).toThrow('对局编号不一致');
    expect(usageMetaLog.size).toBe(0);
  });

  it('重试与重选分开，失败也记可得用量，各项分别统计未知和实测 0', () => {
    const attempts: CallMeta[] = [
      {
        ...BASE,
        selection: 1,
        ok: false,
        errorCode: 'INVALID_OUTPUT',
        failure: 'PARSE_ERROR',
        inputTokens: 5,
        outputTokens: 0,
        cachedTokens: null,
      },
      { ...BASE, selection: 1, attempt: 2, latencyMs: 2 },
      { ...BASE, selection: 2, inputTokens: null, outputTokens: 6, cachedTokens: 2 },
      {
        ...BASE,
        phase: 'POSTMORTEM',
        ok: false,
        errorCode: 'TIMEOUT',
        failure: 'TIMEOUT',
        inputTokens: null,
        outputTokens: null,
        cachedTokens: null,
      },
    ];
    for (const attempt of attempts) usageMetaLog.record(attempt);
    expect(callsOf('g')).toStrictEqual(attempts);
    const usage = { calls: 4, inputTokens: 16, outputTokens: 10, cachedTokens: 2 };
    expect(usageOf('g')).toStrictEqual(usage);
    expect(usageDetailsOf('g')).toStrictEqual({
      ...usage,
      missing: { inputTokens: 2, outputTokens: 1, cachedTokens: 2 },
    });
  });

  it('非法或缺失的 token 不能污染总量或泄露响应，合法零值保留', () => {
    usageMetaLog.record({
      ...BASE,
      inputTokens: -1,
      outputTokens: NaN,
      cachedTokens: 1.5,
    });
    usageMetaLog.record({
      ...BASE,
      inputTokens: 'RAW-INPUT',
      outputTokens: undefined,
      cachedTokens: 0,
    } as unknown as CallMeta);
    expect(callsOf('g')).toStrictEqual([
      { ...BASE, inputTokens: null, outputTokens: null, cachedTokens: null },
      { ...BASE, inputTokens: null, outputTokens: null, cachedTokens: 0 },
    ]);
    expect(usageDetailsOf('g')).toStrictEqual({
      calls: 2,
      ...EMPTY,
      missing: { inputTokens: 2, outputTokens: 2, cachedTokens: 1 },
    });
  });

  it('赛后文本走默认记录口，空白响应重试后仍保留首次用量', async () => {
    let sent = 0;
    const result = await completeText(
      { ...DEFAULT_LLM_CONFIG, apiKey: 'RAW-KEY' },
      [{ role: 'user', content: 'RAW-PROMPT' }],
      {
        gameId: 'g',
        seat: 3,
        fetchImpl: async () => {
          sent += 1;
          const content = sent === 1 ? ' ' : 'RAW-ANSWER';
          const usage =
            sent === 1
              ? { prompt_tokens: 7, completion_tokens: 0 }
              : { completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0 } };
          return Response.json({
            choices: [{ message: { content, reasoning_content: 'RAW-THOUGHT' } }],
            usage,
          });
        },
      },
    );
    expect(result).toBe('RAW-ANSWER');
    expect(sent).toBe(2);
    const calls = callsOf('g');
    expect(calls).toMatchObject([
      {
        phase: 'POSTMORTEM',
        ok: false,
        attempt: 1,
        failure: 'EMPTY_CONTENT',
        errorCode: 'INVALID_OUTPUT',
        inputTokens: 7,
        outputTokens: 0,
        cachedTokens: null,
      },
      {
        phase: 'POSTMORTEM',
        ok: true,
        attempt: 2,
        inputTokens: null,
        outputTokens: 5,
        cachedTokens: 0,
      },
    ]);
    expect(JSON.stringify(calls)).not.toContain('RAW-');
    const totals = { calls: 2, inputTokens: 7, outputTokens: 5, cachedTokens: 0 };
    expect(usageOf('g')).toStrictEqual(totals);
    expect(usageDetailsOf('g')).toStrictEqual({
      ...totals,
      missing: { inputTokens: 1, outputTokens: 0, cachedTokens: 1 },
    });
  });

  it('写入后修改原对象或读出的记录与汇总，都不改变历史', () => {
    const log = new CallMetaLog();
    const meta = { ...BASE };
    log.record(meta);
    recordUsage(meta.gameId, meta);
    meta.inputTokens = 88;
    expect(log.all()).toStrictEqual([BASE]);
    expect(callsOf('g')).toStrictEqual([BASE]);
    for (const entries of [log.all(), callsOf('g')]) {
      for (const entry of entries) entry.model = '修改';
    }
    usageOf('g').calls = 99;
    usageDetailsOf('g').missing.cachedTokens = 42;
    expect(log.all()).toStrictEqual([BASE]);
    expect(callsOf('g')).toStrictEqual([BASE]);
    expect(usageOf('g').calls).toBe(1);
    expect(usageDetailsOf('g').missing).toStrictEqual(EMPTY);
  });

  it('旧记录仍保留错误码。单局释放不影响另一局，全量重置清除明细与汇总', () => {
    const legacy = { ...BASE, ok: false, errorCode: 'INVALID_OUTPUT' };
    usageMetaLog.record(legacy);
    usageMetaLog.record({ ...BASE, gameId: 'other' });
    expect(callsOf('g')).toStrictEqual([legacy]);
    expect(usageMetaLog.size).toBe(2);

    resetUsage('other');
    expect(usageMetaLog.size).toBe(1);
    expect(callsOf('other')).toStrictEqual([]);
    expect(usageOf('other')).toStrictEqual({ calls: 0, ...EMPTY });
    expect(callsOf('g')).toStrictEqual([legacy]);
    expect(usageOf('g').calls).toBe(1);

    resetUsage();
    expect(usageMetaLog.size).toBe(0);
    expect(callsOf('g')).toStrictEqual([]);
    expect(usageDetailsOf('g')).toStrictEqual({ calls: 0, ...EMPTY, missing: EMPTY });
  });
});
