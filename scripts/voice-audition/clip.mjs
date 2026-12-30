// 仅供显式启动的服务端配音批处理调用。一次请求，不在此处重试。
import { SEED_TTS_BASE_URL, readSeedTtsAudioStream } from '../../src/server/voice/volc-tts.ts';

export async function requestClip(voiceId, body) {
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
