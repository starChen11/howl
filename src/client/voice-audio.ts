import type { CharacterId } from '@shared/characters';

// 与九人合录一致，在 24 kHz 单声道上按 10 ms 帧测量有声电平和句中停顿。
const RATE = 24_000;
const FRAME = RATE / 100;

export function mixDialogue(pcm: Float32Array, character: CharacterId): Float32Array {
  const compact = ['char-02', 'char-03', 'char-05', 'char-06', 'char-07'].includes(character);
  const shortGap = character === 'char-02';
  const limit = (shortGap ? 16 : 32) * FRAME;
  let quiet = 0;
  let from = 0;
  let written = 0;
  let sum = 0;
  let frames = 0;
  let peak = 0;
  for (let i = 0; i < pcm.length; i += FRAME) {
    const samples = pcm.subarray(i, i + FRAME);
    let power = 0;
    for (const v of samples) {
      power += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    power /= samples.length;
    if (power > (300 / 32768) ** 2) {
      sum += power;
      frames++;
    }
    if (!compact) continue;
    if (power < (100 / 32768) ** 2) {
      quiet += FRAME;
      continue;
    }
    // 只移除两段语音之间的静音中段，不剪掉起音、气口或收尾。
    if (quiet > limit && i > quiet) {
      const cut = shortGap ? quiet - limit : Math.min(30 * FRAME, Math.round(quiet * 0.35));
      const at = i - Math.round((quiet + cut) / 2);
      pcm.copyWithin(written, from, at);
      written += at - from;
      from = at + cut;
    }
    quiet = 0;
  }
  if (!frames) return pcm;
  pcm.copyWithin(written, from);
  const gain = Math.min(3000 / Math.sqrt(sum / frames), 29000 / peak) / 32768;
  const output = pcm.subarray(0, written + pcm.length - from);
  for (const [i, sample] of output.entries()) output[i] = sample * gain;
  return output;
}

export function wave(pcm: Float32Array): Blob {
  const data = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  data.setUint32(0, 0x52494646); // RIFF
  data.setUint32(4, data.byteLength - 8, true);
  data.setUint32(8, 0x57415645); // WAVE
  data.setUint32(12, 0x666d7420); // fmt
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, RATE, true);
  data.setUint32(28, RATE * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461); // data
  data.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => data.setInt16(44 + 2 * i, Math.round(v * 32768), true));
  return new Blob([data.buffer], { type: 'audio/wav' });
}

/** 沿用原来的 Audio 播放与自动播放恢复流程。不能离线解码时仍可直接播放原声。 */
export async function prepareDialogue(blob: Blob | null, id: CharacterId): Promise<Blob | null> {
  if (blob?.type !== 'audio/mpeg' || typeof OfflineAudioContext === 'undefined') return blob;
  try {
    const decoder = new OfflineAudioContext(1, 1, RATE);
    const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
    return wave(mixDialogue(audio.getChannelData(0), id));
  } catch {
    return blob;
  }
}

export function dialoguePlayer(url: string, id: CharacterId): HTMLAudioElement {
  const sound = new Audio(url);
  if (id === 'char-05') {
    // 雪音 Y2 在合成之后保调加速，保持原音高。
    sound.preservesPitch = true;
    sound.defaultPlaybackRate = sound.playbackRate = 1.06;
  }
  return sound;
}
