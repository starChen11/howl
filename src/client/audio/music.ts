export const MUSIC = {
  day: { title: '窗边的约定', src: '/music/day.mp3' },
  night: { title: '星轨之下', src: '/music/night.mp3' },
  review: { title: '散场以后', src: '/music/review.mp3' },
} as const;
export type Cue = keyof typeof MUSIC;
export const DEFAULT_VOLUME = 32;
export const DUCK = 0.48;
export const CROSSFADE = 1.6;
export const ATTACK = 0.14;
export const RELEASE = 1.6;

export async function loadMusic(context: BaseAudioContext, cue: Cue, signal: AbortSignal) {
  const response = await fetch(MUSIC[cue].src, { signal });
  if (!response.ok) throw new Error('配乐读取失败');
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  return context.decodeAudioData(bytes);
}

interface Track {
  cue: Cue;
  source: AudioBufferSourceNode;
  fade: GainNode;
  start: number;
}

/** 音乐有自己的时钟。暂停不重置进度，切曲不打断单独播放的台词。 */
export class LiveMusic {
  private audio: { ctx: AudioContext; output: GainNode; speech: GainNode } | undefined;
  private track: Track | undefined;
  private request: AbortController | undefined;
  private positions = new Map<Cue, number>();
  private cue: Cue | null = null;
  private volume = 0;
  private talking = false;
  private paused = true;

  set(cue: Cue | null, volume: number) {
    this.volume = volume;
    if (this.cue !== cue || !volume) {
      this.request?.abort();
      this.request = undefined;
      this.cue = cue;
    }
    if (cue && volume) this.play();
    else this.pause();
  }

  private pause() {
    if (this.paused) return;
    this.paused = true;
    if (this.audio) void this.audio.ctx.suspend().catch(() => {});
  }

  // 浏览器要求用户先交互时，等真实手势再启动。普通点击不重复设定增益。
  resume = () => {
    if (this.audio?.ctx.state !== 'running') this.play();
  };

  private play() {
    if (!this.cue || !this.volume || document.hidden || typeof AudioContext === 'undefined') return;
    if (!this.audio && navigator.userActivation?.hasBeenActive === false) return;
    try {
      if (!this.audio) {
        const ctx = new AudioContext({ sampleRate: 48000 });
        const output = ctx.createGain(),
          speech = ctx.createGain();
        output.gain.value = this.volume;
        speech.gain.value = this.talking ? DUCK : 1;
        speech.connect(output);
        output.connect(ctx.destination);
        this.audio = { ctx, output, speech };
      }
      const { ctx, output } = this.audio;
      output.gain.setTargetAtTime(this.volume, ctx.currentTime, 0.035);
      if (this.paused || ctx.state === 'suspended') void ctx.resume().catch(() => {});
      this.paused = false;
      if (this.track?.cue !== this.cue && !this.request) {
        const request = new AbortController();
        this.request = request;
        void this.change(this.cue, request.signal).catch(() => {
          if (request.signal.aborted) return;
          // 新曲不可用时让上一曲退出，下一次切换或重新启用时可恢复。
          this.fadeOut(ctx.currentTime);
        });
      }
    } catch {
      // Web Audio 不可用时保留原来的语音和字幕。
    }
  }

  duck(active: boolean) {
    if (this.talking === active) return;
    this.talking = active;
    if (!this.audio) return;
    const { ctx, speech } = this.audio;
    speech.gain.setTargetAtTime(
      active ? DUCK : 1,
      ctx.currentTime,
      (active ? ATTACK : RELEASE) / 3,
    );
  }

  private fadeOut(now: number) {
    const old = this.track;
    if (!old) return;
    this.track = undefined;
    const gain = old.fade.gain;
    const level = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, now);
    gain.linearRampToValueAtTime(0, now + CROSSFADE);
    old.source.stop(now + CROSSFADE);
    this.positions.set(old.cue, now + CROSSFADE - old.start);
  }

  private async change(cue: Cue, signal: AbortSignal) {
    if (!this.audio) return;
    const { ctx, speech } = this.audio;
    const buffer = await loadMusic(ctx, cue, signal);
    if (signal.aborted) return;
    const source = ctx.createBufferSource(),
      fade = ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.connect(fade);
    fade.connect(speech);
    const now = ctx.currentTime;
    const offset = (this.positions.get(cue) ?? 0) % buffer.duration;
    fade.gain.setValueAtTime(0, now);
    fade.gain.linearRampToValueAtTime(1, now + (this.track ? CROSSFADE : 0.5));
    source.start(now, offset);
    this.fadeOut(now);
    this.track = { cue, source, fade, start: now - offset };
    this.request = undefined;
  }

  visibility = () => {
    if (document.hidden) this.pause();
    else this.play();
  };

  close() {
    this.request?.abort();
    this.request = undefined;
    this.track = undefined;
    if (this.audio) void this.audio.ctx.close().catch(() => {});
    this.audio = undefined;
    this.paused = true;
    this.talking = false;
    this.positions.clear();
  }
}
