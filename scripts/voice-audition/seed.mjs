// 手工调用的服务端批处理。一次只处理指定组，已完成的录音不再计费。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { voiceDirection } from '../../src/server/voice/direction.ts';
import {
  SEED_TTS_BASE_URL,
  readSeedTtsAudioStream,
  seedTtsRequestBody,
  volcTtsVoiceConfig,
} from '../../src/server/voice/volc-tts.ts';
import { CAST, LINES, OUT } from './cast.mjs';

async function synthesize(voiceId, request) {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const response = await fetch(
    SEED_TTS_BASE_URL + '/api/v3/text-to-speech/' + encodeURIComponent(voiceId) + '/streaming',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'X-Api-Key': process.env.VOLC_TTS_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(seedTtsRequestBody(request)),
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
  const groups = process.argv.slice(2);
  if (!groups.length || groups.some((g) => !['A', 'B', 'C'].includes(g))) {
    throw new Error('请指定要付费合成的组 A、B 或 C');
  }
  const env = process.env;
  if (!env.VOLC_TTS_API_KEY?.trim()) throw new Error('缺少火山密钥');
  const config = volcTtsVoiceConfig(env);
  const clones = config.ok ? Object.values(config.map) : [];
  const designed = (env.VOLC_TTS_DESIGN_IDS ?? '').split(',').map((id) => id.trim());
  const selected = designed.filter(Boolean);
  if (groups.includes('A') && !config.ok) throw new Error('当前对局声线未配置齐全');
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

  mkdirSync(OUT, { recursive: true });
  for (const [actor, profile] of CAST.entries()) {
    for (const [scene, [, text, phase, claim]] of LINES.entries()) {
      const instruction = voiceDirection({ personaId: profile.personaId, phase, claim });
      for (const group of groups) {
        const name = group + actor + scene;
        const path = OUT + '/' + name + '.json';
        if (existsSync(path)) continue;
        const voiceId = { A: clones[actor], B: profile.preset, C: designed[actor] }[group];
        if (group === 'C' && !voiceId) continue;
        const clip = await synthesize(voiceId, { text, voiceId, instruction });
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
