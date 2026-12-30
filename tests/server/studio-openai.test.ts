import { chineseVoiceSheet } from '../../scripts/episode/editor';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, it, expect, vi } from 'vitest';
import { compatibleCatalog } from '@server/llm/compatible';
import { CHAT_OPEN } from '@server/llm/prompts/studio';
import { projectFilm, type Film } from '@server/studio/film';
import { checkCast } from '@server/studio/players';
import { initialProgress, produce } from '@server/studio/production';
import { CHARACTER_IDS } from '@shared/characters';
import { FAMILY_IDS, familyOf } from '@shared/studio-families';
import { StudioProgressSchema, StudioRequestSchema, storyOf } from '@shared/studio';

const file = 'configs/studio-openai.example.json';
const settings = JSON.parse(readFileSync(file, 'utf8')) as {
  apiKeyEnv: string;
  model: string;
  baseURL: string;
}[];
const speech = { delivery: { emotion: 'curious', intensity: 2 } };
function castRequest() {
  vi.stubEnv('HOWL_OPENAI_ENV', undefined);
  vi.stubEnv('HOWL_OPENAI_CONFIG', file);
  vi.stubEnv('HOWL_FAKE_AI', '0');
  for (const row of settings) vi.stubEnv(row.apiKeyEnv, 'fake-' + row.apiKeyEnv);
  const models = compatibleCatalog().published?.options ?? [];
  const source = {
    kind: 'models',
    voice: false,
    cast: Object.fromEntries(CHARACTER_IDS.map((id, i) => [id, models[i]])),
  };
  return StudioRequestSchema.parse({ id: randomUUID(), mode: 'slaughter-side', source });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// 假服务只看 SDK 实际发出的消息，不读取引擎状态、私有记录或其它席位的上下文。
function response(text: string) {
  const me = Number(/你是 (\d) 号，身份是/.exec(text)?.[1]);
  const task = /当前需要你做出：([a-z-]+)/.exec(text)?.[1];
  const legal = [...(/本阶段可以指向：(.+?)。/.exec(text)?.[1] ?? '').matchAll(/(\d) 号/g)].map(
    (m) => Number(m[1]),
  );
  const target = legal.find((n) => n !== me) ?? legal[0];
  const reason = '暂时只按眼前的信息来。';
  const order = /可选发言顺序：从 (\d) 号开始（(顺|逆)时针）/.exec(text);
  switch (task) {
    case 'chat':
      return text.includes(CHAT_OPEN)
        ? { action: 'chat', speech: '我想先听你的建议。', reason, ...speech }
        : { action: 'ready', reason };
    case 'wolf-vote':
    case 'wolf-runoff':
      return { action: 'kill', target, reason };
    case 'check':
      return { action: 'check', target, reason };
    case 'witch':
      return { action: 'none', reason };
    case 'shoot':
      return { action: 'shoot', reason };
    case 'sheriff-signup':
      return { action: me <= 2 ? 'signup' : 'no-signup', reason };
    case 'sheriff-withdraw':
      return { action: 'stay', reason };
    case 'sheriff-order':
      return {
        action: 'order',
        target: Number(order?.[1]),
        direction: order?.[2] === '顺' ? 'clockwise' : 'counterclockwise',
        reason,
      };
    case 'badge-transfer':
      return { action: 'tear', reason };
    case 'vote':
    case 'sheriff-vote':
    case 'sheriff-runoff':
      return { action: 'vote', target, reason };
    case 'speak':
    case 'sheriff-speech':
    case 'sheriff-pk':
    case 'sheriff-final-speech':
    case 'last-words':
      return { action: 'speak', speech: '你刚才改主意了，是听到了什么？', reason, ...speech };
  }
  if (text.includes('轮到你拷问'))
    return [
      { target: Number(/可选座位：(\d)/.exec(text)?.[1]), question: '你当时更相信谁？', ...speech },
    ];
  if (text.includes('只返回座位数字')) return Number(/请从 (\d)/.exec(text)?.[1]);
  if (text.includes('独立投出本局 MVP')) return { target: 3 };
  if (/正在拷问你|被大家投为|你获得了本局 MVP/.test(text))
    return { text: '那一票我可想了很久。', ...speech };
  throw new Error('未识别的请求');
}

it('九席走真实 SDK 和引擎。逐渠道核对请求、存档、问答、MVP 和各版的家族保密', async () => {
  const req = castRequest();
  const seen: { model: string; url: string; key: string | null; messages: string }[] = [];
  const server: typeof fetch = async (input, opts) => {
    const { model, messages } = JSON.parse(String(opts?.body)) as {
      model: string;
      messages: { content: string }[];
    };
    const text = messages
      .slice(1)
      .map((v) => v.content)
      .join('\n');
    seen.push({
      model,
      url: String(input),
      key: new Headers(opts?.headers).get('authorization'),
      messages: JSON.stringify(messages),
    });
    return Response.json({
      model,
      choices: [{ message: { role: 'assistant', content: JSON.stringify(response(text)) } }],
      usage: { prompt_tokens: 20, completion_tokens: 5 },
    });
  };
  vi.stubGlobal('fetch', server);
  expect(await checkCast(req, false)).toBeNull();
  const progress = initialProgress(req);
  const saved: Film[] = [];
  const saveAudio = vi.fn();
  const film = await produce(req, {
    progress,
    signal: new AbortController().signal,
    saveAudio,
    saveGame: async (f) => {
      saved.push(f);
    },
  });
  expect(saveAudio).not.toHaveBeenCalled();
  expect(saved).toHaveLength(2);
  for (const version of [...saved, film]) expect(version.cast).toEqual(film.cast);
  expect(StudioProgressSchema.parse(progress).usage).toHaveLength(9);
  expect(progress.calls).toBe(seen.length);
  expect(progress.usage?.reduce((n, e) => n + e.calls, 0)).toBe(seen.length);
  expect(seen.length).toBeGreaterThan(50);
  expect(new Set(film.cast.map((a) => a.family))).toEqual(new Set(FAMILY_IDS));
  for (const row of settings) {
    const requests = seen.filter((v) => v.model === row.model);
    const actor = film.cast.find((a) => a.model === row.model);
    expect(actor?.family).toBe(familyOf(row.model));
    expect(requests.some((v) => v.messages.includes('你是 ' + actor?.seat + ' 号，身份是'))).toBe(
      true,
    );
    expect(requests.filter((v) => v.messages.includes('轮到你拷问'))).toHaveLength(1);
    expect(requests.filter((v) => v.messages.includes('独立投出本局 MVP'))).toHaveLength(1);
    expect(requests.filter((v) => v.messages.includes('你获得了本局 MVP'))).toHaveLength(
      actor?.seat === 3 ? 1 : 0,
    );
    for (const r of requests) {
      expect(r.key).toBe('Bearer fake-' + row.apiKeyEnv);
      expect(r.url).toBe(row.baseURL + '/chat/completions');
      expect(r.messages).not.toMatch(/speechJa|reasonJa|日语|HOWL_|桃奈|雪音|堇雾/);
    }
    expect(progress.usage?.find((m) => m.model === row.model)).toMatchObject({
      calls: requests.length,
      failed: 0,
      returnedModel: row.model,
      inputTokens: 20 * requests.length,
      outputTokens: 5 * requests.length,
    });
  }
  expect(JSON.stringify([progress, film])).not.toMatch(/fake-|HOWL_|baseURL|apiKey|https?:/);
  const daytime = chineseVoiceSheet(film, 'game');
  expect(daytime.length).toBeGreaterThan(0);
  expect(daytime.every((row) => row.delivery?.emotion === 'curious' && !row.voiced)).toBe(true);
  expect(JSON.stringify(daytime)).not.toMatch(/我想先听|暂时只按|那一票我可/);
  const ending = chineseVoiceSheet(film, 'review');
  expect(
    ending.filter((v) => v.actor === 'Grok').every((v) => v.reference.includes('复选 B')),
  ).toBe(true);
  expect(ending.some((v) => v.phase === 'MVP 获奖感言' && v.delivery?.intensity === 2)).toBe(true);
  const review = projectFilm(film, 'audience', 'review');
  expect(JSON.stringify(review)).not.toMatch(/delivery|targetSeats|credential/);
  expect(review.scenes.filter((s) => s.kind === 'answer')).toHaveLength(9);
  expect(review.scenes.find((s) => s.kind === 'acceptance')?.seat).toBe(3);
  expect(projectFilm(film, 'audience', 'game').cast.every((a) => !a.role && a.model)).toBe(true);
  expect(review.cast.every((a) => a.role && a.model)).toBe(true);
  for (const { scene } of film.shots) if (scene.seat) scene.audio = randomUUID();
  for (const part of ['game', 'review'] as const) {
    const roles = projectFilm(film, 'roles', part);
    expect(roles.cast.every((a) => !!a.role && !a.model && a.family === 'hidden')).toBe(true);
    expect(roles.cast.map((a) => a.character)).toEqual(CHARACTER_IDS);
    expect(roles.scenes.some((s) => s.audio)).toBe(false);
    const personal = projectFilm(film, storyOf('char-01'), part);
    expect(personal.cast.filter((a) => a.family !== 'hidden')).toHaveLength(1);
    const seat = personal.cast.find((a) => a.model)?.seat;
    expect(personal.scenes.every((s) => !s.audio || s.seat === seat)).toBe(true);
    expect(new Set(personal.cast.map((a) => a.character)).size).toBe(9);
    expect(JSON.stringify(personal)).not.toMatch(/OPUS|GEMINI|DeepSeek|QWEN|DOUBAO|GLM|Grok|KIMI/);
    expect(projectFilm(film, 'all', part).scenes.some((s) => s.audio)).toBe(true);
  }
});

it('更换配置、伪造请求和不适用的配音不能触发出网', async () => {
  const req = castRequest();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  if (req.source.kind !== 'models') throw new Error('fixture');
  const first = req.source.cast['char-01'];
  if (first === 'deepseek' || first.provider !== 'openai') throw new Error('fixture');
  req.source.voice = true;
  expect(await checkCast(req, true)).toMatchObject({ error: 'CHINESE_CAST' });
  req.source.voice = false;
  first.channel = '其它渠道';
  expect(await checkCast(req, false)).toMatchObject({ error: 'UNAVAILABLE' });
  expect(StudioRequestSchema.safeParse({ ...req, baseURL: 'https://example.org' }).success).toBe(
    false,
  );
  expect(fetch).not.toHaveBeenCalled();
});
