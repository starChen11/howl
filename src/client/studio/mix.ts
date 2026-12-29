import { ATTACK, CROSSFADE, DUCK, RELEASE, loadMusic, type Cue } from '../audio/music';
import { cueOf, LEAD, SAMPLE_RATE, type Segment } from './media';

export const OUTPUT_RATE = 2 * SAMPLE_RATE;

interface Bed {
  cue: Cue;
  pcm: AudioBuffer;
  position: number;
}

function speech(out: AudioBuffer, voice: AudioBuffer) {
  const samples = voice.getChannelData(0);
  const dst = out.getChannelData(0);
  const offset = Math.round(LEAD * OUTPUT_RATE);
  for (let i = 0; i < samples.length; i++) {
    const current = samples[i] ?? 0;
    dst[offset + 2 * i] = current;
    dst[offset + 2 * i + 1] = (current + (samples[i + 1] ?? current)) / 2;
  }
  if (out.numberOfChannels > 1) out.getChannelData(1).set(dst);
}

function protect(value: number) {
  // 强音相加才处理峰值，保留正常对白和音乐的相对响度。
  if (Math.abs(value) <= 0.9) return value;
  return Math.sign(value) * (0.9 + 0.08 * Math.tanh((Math.abs(value) - 0.9) / 0.08));
}

/** 以采样点推进每首曲子，镜头切换与编码速度都不改变音乐进度。 */
export class FilmMix {
  private tracks = new Map<Cue, Bed>();
  private current: Bed | undefined;
  private duck = 1;
  constructor(
    private volume: number,
    private signal: AbortSignal,
  ) {}

  private async bed(cue: Cue) {
    const cached = this.tracks.get(cue);
    if (cached) return cached;
    const ctx = new OfflineAudioContext(2, 1, OUTPUT_RATE);
    const pcm = await loadMusic(ctx, cue, this.signal).catch(() => {
      this.signal.throwIfAborted();
      throw new Error('配乐加载失败，请检查音乐文件或关闭背景音乐后导出。');
    });
    this.signal.throwIfAborted();
    const track = { cue, pcm, position: 0 };
    if (cue === 'review') this.tracks.clear();
    this.tracks.set(cue, track);
    return track;
  }

  async block(segment: Segment, duration: number, voice: AudioBuffer | undefined, ending: boolean) {
    const out = new AudioBuffer({
      numberOfChannels: this.volume ? 2 : 1,
      sampleRate: OUTPUT_RATE,
      length: Math.round(duration * OUTPUT_RATE),
    });
    if (voice) speech(out, voice);
    if (!this.volume) return out;

    const bed = await this.bed(cueOf(segment));
    const previous = this.current !== bed ? this.current : undefined;
    const ramp = this.current === bed ? 0 : Math.round((previous ? CROSSFADE : 0.5) * OUTPUT_RATE);
    const channels = [out.getChannelData(0), out.getChannelData(1)];
    const data = (b: Bed) =>
      channels.map((_, i) => b.pcm.getChannelData(i % b.pcm.numberOfChannels));
    const active = data(bed),
      fading = previous ? data(previous) : null;
    const stop = voice ? Math.round((LEAD + voice.duration) * OUTPUT_RATE) : 0;
    const attack = 1 - Math.exp(-3 / (ATTACK * OUTPUT_RATE));
    const release = 1 - Math.exp(-3 / (RELEASE * OUTPUT_RATE));
    const tail = OUTPUT_RATE * CROSSFADE;
    for (let i = 0; i < out.length; i++) {
      this.duck += i < stop ? (DUCK - this.duck) * attack : (1 - this.duck) * release;
      const mix = i < ramp ? i / ramp : 1;
      const gain = this.volume * this.duck * (ending ? Math.min(1, (out.length - i) / tail) : 1);
      for (let ch = 0; ch < channels.length; ch++) {
        const dst = channels[ch];
        if (!dst) continue;
        const sample = active[ch]?.[bed.position] ?? 0;
        const old = previous && i < ramp ? (fading?.[ch]?.[previous.position] ?? 0) : 0;
        dst[i] = protect((dst[i] ?? 0) + gain * (sample * mix + old * (1 - mix)));
      }
      if (++bed.position === bed.pcm.length) bed.position = 0;
      if (previous && i < ramp && ++previous.position === previous.pcm.length)
        previous.position = 0;
    }
    this.current = bed;
    return out;
  }
}
