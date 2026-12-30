// 不带参数只核对。--limit=N 指累计总上限，失败也留档。请求按内容去重，不调用任何对战模型。
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { seedTtsRequestBody } from '../../../src/server/voice/volc-tts.ts';
import { requestClip } from '../../voice-audition/clip.mjs';
import { pilot } from './game.mjs';
import { casting, vault } from './casting.mjs';
import { readGrokB } from './grok-final.mjs';

const args = process.argv.slice(2);
const film = await pilot();
let jobs;
if (args[0] === '--grok-focus') {
  args.shift();
  jobs = (await import('./grok-focus.mjs')).focusJobs(film);
} else if (args[0] === '--grok-timbre') {
  args.shift();
  jobs = (await import('./grok-colors.mjs')).colorJobs(film);
} else if (args[0] === '--grok-natural') {
  args.shift();
  jobs = (await import('./grok-takes.mjs')).naturalJobs(film);
} else if (args[0] === '--grok') {
  args.shift();
  jobs = (await import('./grok.mjs')).auditionJobs(film);
} else jobs = casting(film);
const ledger = vault + '/attempts';
let used = existsSync(ledger) ? readdirSync(ledger).length : 0;
// 已定稿的成品不能通过补录替代。缺失或损坏时在任何付费调用前失败。
for (const job of jobs) if (job.master) await readGrokB(job.master);
const todo = jobs.filter((j) => !j.master && !existsSync(j.path));
console.log('台词', jobs.length, '待录', todo.length, '本片累计请求', used);
if (args.length > 0 && todo.length) {
  const requested = /^--limit=([1-9]\d{0,2})$/.exec(args[0]);
  const limit = Number(requested?.[1]);
  if (!limit || limit > 500 || args.length !== 1) throw Error('需要有效的已授权总上限 --limit=N');
  if (!process.env.VOLC_TTS_API_KEY?.trim()) throw Error('火山语音服务未配置');
  mkdirSync(ledger, { recursive: true });
  for (const { id, path, request, name } of todo) {
    if (used >= limit) break;
    const body = seedTtsRequestBody(request);
    body.language_code = request.language;
    Object.assign(body.voice_settings, { pitch: request.pitch, speed: request.speed });
    if (request.bitRate) body.output_format.bit_rate = request.bitRate;
    writeFileSync(ledger + '/' + ++used + '.txt', id, { flag: 'wx' });
    try {
      const take = await requestClip(request.voiceId, body);
      writeFileSync(path, JSON.stringify(take), { flag: 'wx' });
      console.log(used, name, id, take.totalMs, 'ms');
    } catch (e) {
      console.error('本次录音未完成', used, name, e.cause?.code ?? e.message);
      process.exitCode = 1;
      break;
    }
  }
}
