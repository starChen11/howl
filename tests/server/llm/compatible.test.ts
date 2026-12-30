import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { compatibleCatalog } from '@server/llm/compatible';
import { studioConfig } from '@server/llm/config';
import { completeText } from '@server/llm/complete-text';
import { decide } from '@server/llm/client';
import { CallMetaLog } from '@server/llm/meta';
import { OpenAISelectionSchema } from '@shared/studio';
import { answerPostmortem } from '@server/postmortem';
import { reviewFixture, trialContext } from '../../../scripts/episode/openai-fixtures';

const key = 'dummy-private-studio-key';
const row = {
  name: '试片',
  model: 'org/example-v1',
  baseURL: 'https://example.invalid/custom/v3/',
  apiKeyEnv: 'HOWL_DEMO_KEY',
};
const temp: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture(rows: unknown[] = [row]) {
  const dir = mkdtempSync(join(tmpdir(), 'howl-compat-'));
  temp.push(dir);
  const file = join(dir, 'catalog.json');
  writeFileSync(file, JSON.stringify(rows));
  return { HOWL_OPENAI_CONFIG: file, HOWL_DEMO_KEY: key };
}

it('未启用时无额外入口。密钥仅从服务端读取，缺项独立停用，选项不能篡改或携带 URL', () => {
  expect(compatibleCatalog({}).published).toBeUndefined();
  const env = fixture([row, { ...row, model: 'other', apiKeyEnv: 'HOWL_ABSENT_KEY' }]);
  const { published, resolve } = compatibleCatalog(env);
  expect(published?.options).toHaveLength(1);
  expect(published?.notice).toContain('1');
  const selection = OpenAISelectionSchema.parse(published?.options[0]);
  const json = JSON.stringify(published);
  for (const privateValue of [key, row.apiKeyEnv, row.baseURL, env.HOWL_OPENAI_CONFIG])
    expect(json).not.toContain(privateValue);
  expect(OpenAISelectionSchema.safeParse({ ...selection, baseURL: row.baseURL }).success).toBe(
    false,
  );
  expect(resolve(selection)?.apiKey).toBe(key);
  expect(resolve({ ...selection, model: 'other' })).toBeUndefined();
  expect(resolve({ ...selection, channel: 'other' })).toBeUndefined();
  expect(resolve({ ...selection, effort: 'high' })).toBeUndefined();
  expect(compatibleCatalog({ ...env, HOWL_FAKE_AI: '1' }).published).toBeUndefined();
  writeFileSync(
    env.HOWL_OPENAI_CONFIG,
    JSON.stringify([{ ...row, baseURL: 'http://127.0.0.1:4000/v1' }]),
  );
  expect(compatibleCatalog(env).resolve(selection)).toBeUndefined();
  expect(compatibleCatalog(env).published?.options).toHaveLength(1);
});

it('拒绝明文外网、不安全路径、请求头、明文密钥与非服务端变量，错误不回显配置', () => {
  for (const patch of [
    { baseURL: 'http://example.org' },
    { baseURL: 'https:example.org' },
    { model: 'https://example.org' },
    { baseURL: 'https://root:' + key + '@example.org' },
    { baseURL: 'https://example.org/v1/chat/completions' },
    { baseURL: 'https://example.org/v1?key=' + key },
    { apiKey: key },
    { headers: { authorization: key } },
    { apiKeyEnv: 'VITE_LLM_KEY' },
  ]) {
    const view = compatibleCatalog(fixture([{ ...row, ...patch }])).published;
    expect(view?.options).toEqual([]);
    expect(JSON.stringify(view)).not.toContain(key);
  }
});

function configForTest() {
  const env = fixture([{ ...row, reasoning_effort: 'medium' }]);
  const catalog = compatibleCatalog(env);
  const base = catalog.resolve(OpenAISelectionSchema.parse(catalog.published?.options[0]));
  if (!base) throw Error('fixture');
  const ctrl = new AbortController();
  const beforeRequest = vi.fn();
  return {
    config: studioConfig(base, { signal: ctrl.signal, beforeRequest, family: 'gpt' }),
    ctrl,
    beforeRequest,
  };
}
const context = { gameId: 'trial', seat: 3 };
function reply(model: string, content: string, usage?: object) {
  return Response.json({
    model,
    choices: [{ message: { role: 'assistant', content, reasoning_content: '不要泄露内部推理' } }],
    usage,
  });
}

it('同一席位的行动与复盘一致使用标准请求，保留版本路径，禁重定向，不注入其它组织或默认采样参数', async () => {
  vi.stubEnv('OPENAI_PROJECT_ID', 'foreign-project');
  vi.stubEnv('OPENAI_ORG_ID', 'foreign-org');
  const { config, beforeRequest } = configForTest();
  const calls: { url: string; opts: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, opts) => {
    calls.push({ url: String(input), opts: opts ?? {} });
    return reply(row.model, JSON.stringify({ action: 'check', target: 4, reason: '先看她。' }), {
      prompt_tokens: 31,
      completion_tokens: 9,
      prompt_tokens_details: { cached_tokens: 7 },
    });
  };
  const metaLog = new CallMetaLog();
  await decide(
    { config, fetchImpl, metaLog },
    { gameId: 'trial', ctx: trialContext(false), mode: 'slaughter-side', seq: 0 },
  );
  await completeText(config, [], { ...context, fetchImpl, metaLog });
  expect(beforeRequest).toHaveBeenCalledTimes(2);
  for (const { url, opts } of calls) {
    expect(url).toBe(row.baseURL + 'chat/completions');
    const headers = new Headers(opts.headers);
    expect(headers.get('authorization')).toBe('Bearer ' + key);
    expect(headers.has('openai-organization') || headers.has('openai-project')).toBe(false);
    expect(opts.redirect).toBe('error');
    expect(JSON.parse(String(opts.body))).toEqual({
      model: row.model,
      reasoning_effort: 'medium',
      messages: expect.any(Array),
    });
  }
  expect(metaLog.all()).toHaveLength(2);
  for (const meta of metaLog.all())
    expect(meta).toMatchObject({
      channel: row.name,
      effort: 'medium',
      model: row.model,
      returnedModel: row.model,
      inputTokens: 31,
      outputTokens: 9,
      cachedTokens: 7,
      ok: true,
    });
  expect(JSON.stringify(metaLog.all())).not.toMatch(/不要泄露|先看她|dummy-private/);
});

it('不接受换型、缺失型号或错误正文，HTTP 错误脱敏且没有隐式重试', async () => {
  for (const model of ['', 'other', null]) {
    const { config, beforeRequest } = configForTest();
    const metaLog = new CallMetaLog();
    const fetchImpl = async () =>
      model === null
        ? Response.json({ error: { message: key } }, { status: 403 })
        : reply(model, 'invalid');
    await expect(
      completeText(config, [], { ...context, fetchImpl, metaLog }),
    ).rejects.toMatchObject({ code: model === null ? 'BAD_REQUEST' : 'MODEL_MISMATCH' });
    expect(beforeRequest).toHaveBeenCalledTimes(1);
    expect(metaLog.all()[0]).toMatchObject({ usageMissing: true, ok: false });
    expect(JSON.stringify(metaLog.all())).not.toContain(key);
  }
});

it('只解析正文中的一个决定，不把思考前缀或多个目标当成正式行动', async () => {
  const { config } = configForTest();
  const test = (content: string) =>
    decide(
      { config: { ...config, maxRetries: 0 }, fetchImpl: async () => reply(row.model, content) },
      { gameId: 'trial', seq: 1, mode: 'slaughter-side', ctx: trialContext(false) },
    );
  const body = JSON.stringify({ action: 'check', target: '4 号', reason: '听听她怎么说。' });
  const output = await test(
    '<think>{"action":"check","target":2}</think>\n\x60\x60\x60json\n' + body + '\n\x60\x60\x60',
  );
  expect(output).toMatchObject({
    decision: { action: 'check', target: 4, reason: '听听她怎么说。' },
  });
  await expect(test(body.replace('4 号', '4号或5号'))).rejects.toMatchObject({
    code: 'INVALID_OUTPUT',
  });
  for (const leaked of ['<think>' + body, key, body + '</think>']) {
    await expect(test(leaked)).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
  }
  await expect(
    completeText(config, [], {
      ...context,
      metaLog: new CallMetaLog(),
      fetchImpl: async () => reply(row.model, '<thinking>别公开</thinking>\n' + '正确台词'),
    }),
  ).resolves.toBe('正确台词');
});

it('取消后不出网。换密钥保留绑定，换地址或重复配置必须重新选角', async () => {
  const { config, ctrl, beforeRequest } = configForTest();
  ctrl.abort();
  await expect(completeText(config, [], context)).rejects.toMatchObject({ name: 'AbortError' });
  expect(beforeRequest).not.toHaveBeenCalled();
  const env = fixture();
  const selected = OpenAISelectionSchema.parse(compatibleCatalog(env).published?.options[0]);
  expect(compatibleCatalog({ ...env, HOWL_DEMO_KEY: 'new-dummy' }).resolve(selected)?.apiKey).toBe(
    'new-dummy',
  );
  expect(
    compatibleCatalog(fixture([{ ...row, baseURL: 'https://new.example.invalid/v1' }])).resolve(
      selected,
    ),
  ).toBeUndefined();
  expect(compatibleCatalog(fixture([row, row])).published?.options).toEqual([]);
  expect(compatibleCatalog({ ...env, HOWL_FAKE_AI: '1' }).published).toBeUndefined();
});

it('本机专用文件可单独装载，显式清单优先，不污染环境或泄露密钥', () => {
  const env = fixture();
  const root = temp.at(-1);
  if (!root) throw new Error('fixture');
  mkdirSync(join(root, 'Howl'));
  const secret = join(root, 'Howl', 'studio.env');
  writeFileSync(
    secret,
    'HOWL_OPENAI_CONFIG=' +
      JSON.stringify(env.HOWL_OPENAI_CONFIG.replaceAll('\\', '/')) +
      '\nHOWL_DEMO_KEY=' +
      key +
      '\n',
  );
  const local = { LOCALAPPDATA: root };
  const selected = compatibleCatalog(local);
  expect(selected.published?.options).toHaveLength(1);
  expect(Object.keys(local)).toEqual(['LOCALAPPDATA']);
  expect(
    compatibleCatalog({ ...local, HOWL_OPENAI_CONFIG: env.HOWL_OPENAI_CONFIG }).published?.options,
  ).toHaveLength(0);
  expect(compatibleCatalog({ ...local, HOWL_OPENAI_ENV: '' }).published).toBeUndefined();
  const confused = compatibleCatalog(fixture([{ ...row, name: key }]));
  expect(JSON.stringify(confused.published)).not.toContain(key);
});

it('自定义模型的复盘只采信结构化正文和无歧义的一票', async () => {
  const { config } = configForTest();
  await expect(
    answerPostmortem(
      reviewFixture,
      { kind: 'answer', seat: 4, target: 3, question: '你怎么看？', history: [] },
      {},
      async () => '内部分析及未格式化材料',
      undefined,
      config,
    ),
  ).rejects.toThrow('复盘回答缺少结构化正文');
  const vote = async (text: string) =>
    answerPostmortem(
      reviewFixture,
      { kind: 'vote', seat: 3, candidates: [1, 2], history: [] },
      {},
      async () => text,
      undefined,
      config,
    );
  await expect(vote('排除1号，我投2号')).rejects.toThrow('复盘投票无效');
  await expect(vote('2号')).resolves.toMatchObject({ target: 2 });
});
