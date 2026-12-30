// 手工调用的服务端批处理。一次只处理指定组，已完成的录音不再计费。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { voiceDirection } from '../../src/server/voice/direction.ts';
import {
  SEED_TTS_BASE_URL,
  readSeedTtsAudioStream,
  seedTtsRequestBody,
  volcTtsVoiceConfig,
} from '../../src/server/voice/volc-tts.ts';
import { auditionOptions, CAST, JAPANESE, LINES } from './cast.mjs';
import { FINALS_DIR, finalRequests, originalClip } from './finals.mjs';
import { SUMIRE_DIR, TAKES_DIR, sumireRequests } from './sumire.mjs';
import { ORIGINALS_DIR, originalRequests } from './originals.mjs';
import { RECAST_DIR, recastRequests } from './recast.mjs';
import { REFINEMENTS_DIR, refinementRequests } from './refinements.mjs';
import { TEMPO_DIR, tempoRequests } from './tempo.mjs';
import { DUO_DIR, duoRequests } from './duo.mjs';
import { YUZU_DIR, yuzuRequests } from './yuzu.mjs';
import { ENSEMBLE_DIR, ensembleRequests } from './ensemble.mjs';
import { dir as familyDir } from './families/cast.mjs';
import { familyRequests } from './families/readings.mjs';
import { second, compareRequests } from './families/take-two.mjs';
import { third, referenceRequests } from './families/third.mjs';

const { japanese, groups, out } = auditionOptions(process.argv.slice(2));
const finals = !japanese && groups.length === 1 && groups[0] === '--finals';
const rounds = new Map([
  ['--sumire', { dir: SUMIRE_DIR, jobs: sumireRequests }],
  ['--sumire-takes', { dir: TAKES_DIR, jobs: (ids, sample) => sumireRequests(ids, sample, true) }],
  ['--originals', { dir: ORIGINALS_DIR, jobs: originalRequests }],
  ['--recast', { dir: RECAST_DIR, jobs: recastRequests }],
  ['--refinements', { dir: REFINEMENTS_DIR, jobs: refinementRequests }],
  ['--tempo', { dir: TEMPO_DIR, jobs: tempoRequests }],
  ['--duo', { dir: DUO_DIR, jobs: duoRequests }],
  ['--yuzu', { dir: YUZU_DIR, jobs: yuzuRequests }],
  ['--ensemble', { dir: ENSEMBLE_DIR, jobs: ensembleRequests }],
  ['--families', { dir: familyDir + '/studio', jobs: familyRequests }],
  ['--families-compare', { dir: second + '/studio', jobs: compareRequests }],
  ['--families-reference', { dir: third + '/takes', jobs: referenceRequests }],
]);
const dialogue =
  !japanese && (groups.length === 1 || (groups.length === 2 && groups[1] === '--sample'))
    ? rounds.get(groups[0])
    : undefined;

async function synthesize(voiceId, request) {
  const body = seedTtsRequestBody(request);
  if (japanese || finals || dialogue) body.language_code = request.language ?? 'ja';
  if (finals || (dialogue && dialogue.dir !== ORIGINALS_DIR))
    Object.assign(body.voice_settings, { pitch: request.pitch, speed: request.speed });
  if (request.bitRate) body.output_format.bit_rate = request.bitRate;
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const response = await fetch(
    SEED_TTS_BASE_URL + '/api/v3/text-to-speech/' + encodeURIComponent(voiceId) + '/streaming',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'X-Api-Key': process.env.VOLC_TTS_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => null);
    throw new Error('HTTP ' + response.status + ' / 服务码 ' + Number(error?.code ?? 0));
  }

  // ready 可能单独出现，首包计到首个音频事件；整段耗时包含接收完毕和解码。
  let firstMs = null;
  let prefix = '';
  const decoder = new TextDecoder();
  const stream = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, output) {
        if (firstMs === null) {
          prefix += decoder.decode(chunk, { stream: true });
          if (/"event"\s*:\s*"audio"/.test(prefix)) firstMs = elapsed();
        }
        output.enqueue(chunk);
      },
    }),
  );
  const result = await readSeedTtsAudioStream(stream);
  if (!result.ok) throw new Error(result.message);
  return { firstMs, totalMs: elapsed(), audio: Buffer.from(result.audio).toString('base64') };
}

async function main() {
  if (
    !finals &&
    !dialogue &&
    (!groups.length || groups.some((g) => !['A', 'B', 'C'].includes(g)))
  ) {
    throw new Error(
      '请指定要付费合成的组 A、B、C，或使用 --finals、' +
        [...rounds.keys()].join('、') +
        '（除 --finals 外的对话可加 --sample）',
    );
  }
  const env = process.env;
  if (!env.VOLC_TTS_API_KEY?.trim()) throw new Error('缺少火山密钥');
  const config = volcTtsVoiceConfig(env);
  const clones = config.ok ? Object.values(config.map) : [];
  const designed = (env.VOLC_TTS_DESIGN_IDS ?? '').split(',').map((id) => id.trim());
  const selected = designed.filter(Boolean);
  if (
    (finals ||
      (dialogue && [SUMIRE_DIR, ORIGINALS_DIR, RECAST_DIR, ENSEMBLE_DIR].includes(dialogue.dir)) ||
      groups.includes('A')) &&
    !config.ok
  )
    throw new Error('当前对局声线未配置齐全');
  if (dialogue) {
    const sample = groups[1] === '--sample';
    const jobs = [...dialogue.jobs(clones, sample)];
    if (jobs.some((job) => job.reuse && !existsSync(job.path))) throw new Error('缺少前轮固定录音');
    mkdirSync(dialogue.dir, { recursive: true });
    for (const { path, reuse, ...request } of jobs) {
      if (reuse || existsSync(path)) continue;
      const clip = await synthesize(request.voiceId, request);
      writeFileSync(path, JSON.stringify(clip), { flag: 'wx' });
      console.log(path, clip.firstMs, clip.totalMs, 'ms');
    }
    return;
  }
  if (finals) {
    for (const a of CAST.keys()) {
      for (const s of LINES.keys()) {
        if (!existsSync(originalClip(a, s)))
          throw new Error('缺少上一轮日语原版样音：' + CAST[a].name);
      }
    }
    mkdirSync(FINALS_DIR, { recursive: true });
    for (const { name, ...request } of finalRequests(clones)) {
      const path = FINALS_DIR + '/' + name + '.json';
      if (existsSync(path)) continue;
      const clip = await synthesize(request.voiceId, request);
      writeFileSync(path, JSON.stringify(clip), { flag: 'wx' });
      console.log(name, clip.firstMs, clip.totalMs, 'ms');
    }
    return;
  }
  if (
    groups.includes('C') &&
    (!config.ok ||
      designed.length !== CAST.length ||
      !selected.length ||
      new Set(selected).size !== selected.length ||
      selected.some((id) => !/^S_[a-zA-Z0-9_-]+$/.test(id) || clones.includes(id)))
  ) {
    throw new Error('C 组按角色顺序填写已设计音色，空位留空，不能重复或使用对局声线');
  }

  mkdirSync(out, { recursive: true });
  for (const [actor, profile] of CAST.entries()) {
    for (const [scene, [tag, chinese, phase, claim]] of LINES.entries()) {
      const text = japanese ? JAPANESE[tag] : chinese;
      if (!text) throw new Error('缺少试听台词 ' + tag);
      const acting = voiceDirection({ personaId: profile.personaId, phase, claim });
      const instruction = japanese
        ? '用自然的东京标准日语和朋友玩人狼游戏，' + profile.style + '，像在接朋友的话。' + acting
        : acting;
      for (const group of groups) {
        const name = group + actor + scene;
        const path = out + '/' + name + '.json';
        if (existsSync(path)) continue;
        const voiceId = { A: clones[actor], B: profile.preset, C: designed[actor] }[group];
        if (group === 'C' && !voiceId) continue;
        // 部分预置声音的日语开头会吞掉第一个假名，留一个起音停顿。
        const speech = japanese && group === 'B' ? '……' + text : text;
        const clip = await synthesize(voiceId, { text: speech, voiceId, instruction });
        writeFileSync(path, JSON.stringify(clip), { flag: 'wx' });
        console.log(name, clip.firstMs, clip.totalMs, 'ms');
      }
    }
  }
}

main().catch((error) => {
  console.error('选秀合成停止', error.cause?.code ?? error.message);
  process.exitCode = 1;
});
