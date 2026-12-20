/**
 * Web Audio API 零外部资源轻音效合成器（RFC-034 §2.4 / AC-8）。
 *
 * - 零外置音频文件、零新增第三方依赖；
 * - 5 类 80–280ms 轻柔拟态微音效；
 * - 无 AudioContext 或自动播放策略拒绝（resume reject）时静默降级，绝不抛错或影响 VoiceGate。
 */

export const SFX_KINDS = ['cardFlip', 'nightChime', 'dayBell', 'voteTap', 'hunterShot'] as const;
export type SfxKind = (typeof SFX_KINDS)[number];

export const SFX_STORAGE_KEY = 'howl.sfx.enabled';

interface AudioContextHost {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

let sharedContext: AudioContext | null = null;

/** 测试辅助：清理缓存的 AudioContext 实例。 */
export function resetSfxContextForTest(): void {
  sharedContext = null;
}

/** 读取持久化的「界面音效」开关（默认开启，storage 异常时安全回退 true）。 */
export function readSfxEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || window.localStorage === undefined) return true;
    const raw = window.localStorage.getItem(SFX_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

/** 写入「界面音效」开关到 localStorage。 */
export function writeSfxEnabled(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || window.localStorage === undefined) return;
    window.localStorage.setItem(SFX_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // 隐私模式或受限存储静默忽略
  }
}

function resolveAudioContext(): AudioContext | null {
  if (sharedContext !== null && sharedContext.state !== 'closed') return sharedContext;
  const host = globalThis as unknown as AudioContextHost;
  const Ctor = host.AudioContext ?? host.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    sharedContext = new Ctor();
    return sharedContext;
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq: number;
    delay: number;
    duration: number;
    peakGain: number;
  },
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + options.delay;
  const end = start + options.duration;

  osc.type = options.type;
  osc.frequency.setValueAtTime(options.startFreq, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFreq), end);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(
    options.peakGain,
    start + Math.min(0.018, options.duration / 3),
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.01);
}

function synthesize(ctx: AudioContext, kind: SfxKind): void {
  switch (kind) {
    case 'cardFlip':
      scheduleTone(ctx, {
        type: 'triangle',
        startFreq: 587,
        endFreq: 880,
        delay: 0,
        duration: 0.11,
        peakGain: 0.055,
      });
      scheduleTone(ctx, {
        type: 'sine',
        startFreq: 880,
        endFreq: 1175,
        delay: 0.05,
        duration: 0.09,
        peakGain: 0.04,
      });
      return;
    case 'nightChime':
      scheduleTone(ctx, {
        type: 'sine',
        startFreq: 880,
        endFreq: 659,
        delay: 0,
        duration: 0.14,
        peakGain: 0.05,
      });
      scheduleTone(ctx, {
        type: 'sine',
        startFreq: 659,
        endFreq: 523,
        delay: 0.1,
        duration: 0.16,
        peakGain: 0.045,
      });
      return;
    case 'dayBell':
      scheduleTone(ctx, {
        type: 'sine',
        startFreq: 587,
        endFreq: 587,
        delay: 0,
        duration: 0.24,
        peakGain: 0.06,
      });
      scheduleTone(ctx, {
        type: 'sine',
        startFreq: 1175,
        endFreq: 1175,
        delay: 0.04,
        duration: 0.2,
        peakGain: 0.035,
      });
      return;
    case 'voteTap':
      scheduleTone(ctx, {
        type: 'triangle',
        startFreq: 520,
        endFreq: 330,
        delay: 0,
        duration: 0.085,
        peakGain: 0.06,
      });
      return;
    case 'hunterShot':
      scheduleTone(ctx, {
        type: 'sawtooth',
        startFreq: 260,
        endFreq: 64,
        delay: 0,
        duration: 0.16,
        peakGain: 0.065,
      });
      scheduleTone(ctx, {
        type: 'triangle',
        startFreq: 640,
        endFreq: 140,
        delay: 0.02,
        duration: 0.12,
        peakGain: 0.04,
      });
      return;
  }
}

/**
 * 播放一次轻量拟态音效。
 *
 * 返回是否成功发起合成调度；当开关关闭、总静音或环境不支持时静默返回 `false`。
 */
export function playSfx(kind: SfxKind, options?: { enabled?: boolean; muted?: boolean }): boolean {
  if (options?.enabled === false || options?.muted === true) return false;
  const ctx = resolveAudioContext();
  if (ctx === null) return false;
  try {
    if (ctx.state === 'suspended') {
      if (typeof ctx.resume === 'function') {
        const maybePromise = ctx.resume();
        if (maybePromise !== undefined && typeof maybePromise.catch === 'function') {
          void maybePromise.catch(() => undefined);
        }
      }
      // 尚未解封时跳过本次调度，避免自动播放解封瞬间集中补放积压音效
      return false;
    }
    synthesize(ctx, kind);
    return true;
  } catch {
    return false;
  }
}
