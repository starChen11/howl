import { familyOf } from '@shared/studio-families';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { compatibleCatalog } from '@server/llm/compatible';
import { studioConfig, type LlmConfig } from '@server/llm/config';
import { decide, LlmError } from '@server/llm/client';
import { completeText } from '@server/llm/complete-text';
import { CallMetaLog } from '@server/llm/meta';
import { toAction } from '@server/llm/to-action';
import { answerPostmortem } from '@server/postmortem';
import {
  fixtures,
  reviewFixture,
  reviewQuestion,
  trialContext,
  trialDirection,
} from './openai-fixtures';

const scenarios = ['ping', 'night', 'speech', 'review', 'night-v2'] as const;
type Scenario = (typeof scenarios)[number];
const folder = 'reports/studio-openai-trial';
const gameId = 'trial';
const seat = 3;
const chinese = (s: string) => /\p{Script=Han}/u.test(s) && !/[\u3040-\u30ff]/u.test(s);
// 仅供人工抽验公开中文台词。正文出现字母、连续长数字或其它非对白字符时不摘录。
function publicSample(line: string) {
  return line.length <= 160 &&
    /^[\p{Script=Han}\p{P}0-9\p{Zs}～]+$/u.test(line) &&
    !/\d{4}/.test(line)
    ? { line }
    : {};
}
async function exercise(config: LlmConfig, scenario: Scenario, metaLog: CallMetaLog) {
  if (scenario === 'ping') {
    const output = await completeText(config, fixtures.ping, { gameId, seat, metaLog });
    z.strictObject({ seat: z.literal(seat) }).parse(JSON.parse(output));
    return {};
  }
  if (scenario === 'review') {
    let structured = false;
    let delivery = false;
    const answer = await answerPostmortem(
      reviewFixture,
      { kind: 'answer', seat: 4, target: seat, question: reviewQuestion, history: [] },
      {},
      (base, messages, context) => completeText(base, messages, { ...context, metaLog }),
      (_speaker, _text, _ja, mood) => {
        structured = true;
        delivery = !!mood;
      },
      config,
    );
    if (answer.kind !== 'answer' || !structured || !chinese(answer.text)) throw new Error();
    return { characters: answer.text.length, delivery, ...publicSample(answer.text) };
  }
  const speech = scenario === 'speech';
  const ctx = trialContext(speech);
  const result = await decide(
    { config, metaLog },
    {
      gameId,
      seq: 1,
      ctx,
      mode: 'slaughter-side',
      ...(speech ? { instruction: trialDirection } : {}),
    },
  );
  if ('duplicate' in result || !result.decision.reason.trim()) throw new Error();
  const action = toAction(
    result.decision,
    { seat, day: 1, phase: speech ? 'DAY_SPEECH' : 'NIGHT_SEER', legalTargets: ctx.legalTargets },
    1,
  );
  if ('reject' in action) throw new Error();
  if (speech && action.action.type === 'SPEECH' && chinese(action.action.text)) {
    const line = action.action.text;
    return {
      characters: line.length,
      ...publicSample(line),
      ruleMention: /自救|救自己|自保/.test(line),
      delivery: !!result.decision.delivery,
    };
  }
  if (!speech && action.action.type === 'SEER_CHECK') return {};
  throw new Error();
}

async function main() {
  const args = process.argv.slice(2);
  const live = args[0] === '--live';
  const scenario = scenarios.find((s) => s === args[1]);
  if (args.length && (!live || !scenario || args.length > 3)) throw new Error();
  const catalog = compatibleCatalog();
  const all = catalog.published?.options ?? [];
  if (!all.length) throw new Error();
  const subset = all.filter((row) => !args[2] || row.model === args[2]);
  if (
    !subset.length ||
    (live && (all.length > 9 || new Set(all.map((o) => o.model.toLowerCase())).size !== all.length))
  )
    throw new Error();
  if (!live || !scenario) {
    console.log(
      '仅检查本地配置，未请求模型。',
      all.map((o) => o.model),
      catalog.published?.notice ?? '',
    );
    return;
  }
  mkdirSync(folder, { recursive: true });
  const replay = ['grok-4.7', 'glm-5-4-261123', 'qwen4-max', 'doubao-seed-2-1-pro-260915'];
  for (const row of subset) {
    if (scenario === 'night-v2' && !replay.includes(row.model)) continue;
    const base = catalog.resolve(row);
    if (!base) throw new Error();
    const id = createHash('sha256').update(row.model.toLowerCase()).digest('hex').slice(0, 24);
    if (scenario === 'night-v2') {
      const previous = JSON.parse(readFileSync(join(folder, id + '-night.json'), 'utf8'));
      if (
        previous.ok !== false ||
        previous.scenario !== 'night' ||
        previous.model !== row.model ||
        previous.channel !== row.channel ||
        previous.error !== 'INVALID_OUTPUT'
      )
        throw new Error();
    }
    const claim = join(folder, id + '-' + scenario);
    if (existsSync(claim)) {
      console.log(row.model, scenario, '已占用，跳过');
      continue;
    }
    const receipt = { model: row.model, channel: row.channel, scenario };
    const meta = new CallMetaLog();
    const family = familyOf(row.model);
    const config = studioConfig(
      { ...base, maxRetries: 0 },
      {
        signal: new AbortController().signal,
        ...(family ? { family } : {}),
        beforeRequest: () => {
          // 先独占名额再出网。进程中断、重复运行、换渠道或重复点击均不会重发本题。
          writeFileSync(claim, JSON.stringify(receipt), { flag: 'wx' });
        },
      },
    );
    let result: object;
    try {
      result = { ...(await exercise(config, scenario, meta)), ok: true };
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof LlmError ? error.code : 'INVALID_FIXTURE_RESPONSE',
        ...(error instanceof LlmError && /^模型服务返回 \d+$/.test(error.message)
          ? { httpStatus: error.message.slice(-3) }
          : {}),
      };
      process.exitCode = 1;
    }
    const record = { ...receipt, ...result, attempts: meta.all() };
    if (meta.size !== 1) throw new Error();
    writeFileSync(claim + '.json', JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(record));
  }
}
void main().catch(() => {
  console.error(
    '联调未完成，请检查本地配置、型号、记录目录与参数。仅 --live 加单个任务名才会发出请求。',
  );
  process.exitCode = 1;
});
