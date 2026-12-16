import { useEffect, useRef, useState } from 'react';

import type { ApiClient } from '../api';
import type { Announcement } from '../voice';
import { speakAnnouncement } from '../voice';

function isAutoplayBlocked(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'NotAllowedError'
  );
}

type VoiceAudioCache = Map<number, Promise<Blob | null>>;

function voiceAudioFor(
  cache: VoiceAudioCache,
  api: ApiClient,
  gameId: string,
  seq: number,
): Promise<Blob | null> {
  let request = cache.get(seq);
  if (request === undefined) {
    // 预取失败与前台请求失败一样走「null → 浏览器语音」回退，不留下未处理 rejection。
    request = api.voiceAudio(gameId, seq).catch(() => null);
    cache.set(seq, request);
  }
  return request;
}

/**
 * Galgame 式语音队列（RFC-025）。
 *
 * 当前台词是主内容；点击/Enter/空格取消当前播报并下一条。
 * 播放中每 5 秒给服务端心跳；队列空时发 played，放行真人回合。
 */
export function VoiceStage({
  gameId,
  api,
  announcements,
  phaseHint,
  autoAdvance = true,
  ttsEnabled = false,
  onActiveChange,
  onCurrentChange,
}: {
  gameId: string;
  api: ApiClient;
  announcements: Announcement[];
  phaseHint?: string;
  /** 默认播完自动去下一条；设置里可以关掉。 */
  autoAdvance?: boolean;
  /** 服务端已配置本地 TTS；旧服务端/测试默认走浏览器 speechSynthesis。 */
  ttsEnabled?: boolean;
  onActiveChange: (active: boolean) => void;
  onCurrentChange: (current: Announcement | null) => void;
}) {
  const report = (status: 'playing' | 'played' | 'off', seq = 0): void => {
    if (typeof api.voiceStatus !== 'function') return;
    void api.voiceStatus(gameId, status, seq);
  };
  const [queue, setQueue] = useState<Announcement[]>([]);
  const [current, setCurrent] = useState<Announcement | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [playbackKind, setPlaybackKind] = useState<'browser' | 'audio' | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCache = useRef<VoiceAudioCache>(new Map());
  const blockedRef = useRef(false);
  const seen = useRef(0);
  const initialized = useRef(false);
  const token = useRef(0);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;

  useEffect(() => {
    const last = announcements.at(-1)?.seq ?? 0;
    // 首次打开语音时不要回放整局历史，只从当前时刻之后开始。
    if (!initialized.current) {
      initialized.current = true;
      seen.current = last;
      return;
    }
    const fresh = announcements.filter((item) => item.seq > seen.current);
    if (last > seen.current) seen.current = last;
    if (fresh.length > 0) setQueue((previous) => [...previous, ...fresh]);
  }, [announcements]);

  useEffect(() => {
    console.log(
      '[voice] state',
      current?.seq,
      queue.map((item) => item.seq),
    );
    if (current === null && queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    }
  }, [current, queue]);

  useEffect(() => {
    if (current !== null) {
      onActiveChange(true);
      onCurrentChange(current);
    } else if (queue.length === 0) {
      // 注意：current===null 且 queue 非空只是「正在提升下一条」的中间 commit。
      // 这时不能先报 false，否则 App 会闪出输入区并提前发 turnStatus('ready')。
      onActiveChange(false);
      onCurrentChange(null);
    }
  }, [current, queue.length, onActiveChange, onCurrentChange]);

  useEffect(() => {
    return () => {
      onActiveChange(false);
      onCurrentChange(null);
    };
  }, [onActiveChange, onCurrentChange]);

  // 队列长度不能放进播报 effect 的依赖：把下一条从 queue 移到 current 会改变
  // queue.length，若此时依赖它，React 会先 cancel 当前句再重启同一句，
  // 浏览器里听起来就是“女声播一半又换男声重播”。
  useEffect(() => {
    if (current === null && queue.length === 0) report('played');
  }, [current, queue.length]);

  // LLM 往往已经提前把几条发言写好了。当前句还在合成/播放时先要后两条，
  // 服务端会串行合成；这样长句的 15s 生成能被前一句 24s 的播放完全盖住。
  useEffect(() => {
    if (!ttsEnabled || typeof api.voiceAudio !== 'function') return;
    for (const item of queue.slice(0, 2)) {
      void voiceAudioFor(audioCache.current, api, gameId, item.seq);
    }
  }, [api, gameId, queue, ttsEnabled]);

  useEffect(() => {
    return () => audioCache.current.clear();
  }, [gameId]);

  useEffect(() => {
    if (current === null) return;
    report('playing', current.seq);
    if (ttsEnabled) {
      setPreparing(false);
      setPlaybackKind(null);
      setAudioBlocked(false);
      blockedRef.current = false;
    }
    const heartbeat = setInterval(() => {
      report('playing', current.seq);
    }, 5_000);
    const local = ++token.current;
    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    let utterance: SpeechSynthesisUtterance | null = null;
    const finish = () => {
      if (local === token.current && autoAdvanceRef.current) setCurrent(null);
    };
    const useBrowserSpeech = () => {
      if (cancelled || local !== token.current) return;
      if (ttsEnabled) {
        setPreparing(false);
        setPlaybackKind('browser');
      }
      try {
        utterance = speakAnnouncement(
          current.text,
          current.seat,
          window.speechSynthesis?.getVoices() ?? [],
          finish,
        );
      } catch {
        utterance = null;
      }
      if (utterance === null) {
        // 浏览器不支持或被策略拒绝：不再挂着 playing 心跳，退出 Galgame 语音流，
        // 让后面的文字输入/事件继续走（autoAdvance=false 时也一样）。
        report('off');
        setQueue([]);
        setCurrent(null);
      } else {
        utterance.onerror = () => {
          if (cancelled || local !== token.current) return;
          // speechSynthesis 的失败回调（不是 throw）也要立即 off，不能只走 finish，
          // 否则 autoAdvance=false 时 heartbeat 会一直挂在 playing。
          report('off');
          setQueue([]);
          setCurrent(null);
        };
      }
    };
    if (ttsEnabled && typeof api.voiceAudio === 'function') {
      setPreparing(true);
      const request = voiceAudioFor(audioCache.current, api, gameId, current.seq);
      // 本句已经开始使用，从缓存里移除；否则 resolve 出来的 Blob 会一直被 Map 持有。
      audioCache.current.delete(current.seq);
      void request
        .then((blob) => {
          if (cancelled || local !== token.current) return;
          if (blob === null) {
            useBrowserSpeech();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          audio = new Audio(objectUrl);
          audioRef.current = audio;
          audio.onended = finish;
          audio.onerror = () => useBrowserSpeech();
          setPreparing(false);
          setPlaybackKind('audio');
          void audio.play().catch((error: unknown) => {
            if (cancelled || local !== token.current) return;
            if (isAutoplayBlocked(error)) {
              // Chrome/Edge 的自动播放策略：没有用户手势时 play() 会拒绝。
              // 保留这一句、停住队列，等一次真实点击后再从同一句继续。
              blockedRef.current = true;
              setAudioBlocked(true);
              return;
            }
            useBrowserSpeech();
          });
        })
        .catch(() => useBrowserSpeech());
    } else {
      useBrowserSpeech();
    }
    return () => {
      cancelled = true;
      clearInterval(heartbeat);
      if (utterance !== null) window.speechSynthesis?.cancel();
      if (audio !== null) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [api, current, gameId, ttsEnabled]);

  useEffect(() => {
    if (!autoAdvance || current === null) return;
    if (ttsEnabled && playbackKind !== 'browser') return;
    // 浏览器 TTS 在部分窗口/语音包下不触发 onend。不要按文本长度硬切语音：
    // 轮询 speechSynthesis.speaking，真正说完（或浏览器明确未在播）才自动下一条。
    const timer = setInterval(() => {
      if (window.speechSynthesis?.speaking !== true) setCurrent(null);
    }, 500);
    return () => clearInterval(timer);
  }, [autoAdvance, current, playbackKind, ttsEnabled]);

  useEffect(() => {
    return () => {
      report('off');
    };
  }, [api, gameId]);

  const advance = () => {
    token.current += 1;
    blockedRef.current = false;
    setAudioBlocked(false);
    audioRef.current?.pause();
    audioRef.current = null;
    window.speechSynthesis?.cancel();
    if (queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    } else {
      setCurrent(null);
    }
  };

  const resumeBlockedAudio = () => {
    const audio = audioRef.current;
    if (audio === null) return;
    void audio.play().then(
      () => {
        blockedRef.current = false;
        setAudioBlocked(false);
      },
      (error: unknown) => {
        if (isAutoplayBlocked(error)) return;
        setAudioBlocked(false);
      },
    );
  };

  if (current === null) {
    if (phaseHint === undefined || phaseHint.trim() === '') return null;
    return (
      <section className="voice-stage voice-stage--idle" aria-label="阶段提示">
        <span className="voice-stage__idle-label">当前阶段</span>
        <p className="voice-stage__idle-text">{phaseHint}</p>
      </section>
    );
  }
  return (
    <section
      className="voice-stage"
      role="dialog"
      aria-label="当前发言"
      tabIndex={0}
      onClick={() => {
        if (audioBlocked) {
          resumeBlockedAudio();
          return;
        }
        advance();
      }}
      onKeyDown={(event) => {
        if (audioBlocked) {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            resumeBlockedAudio();
          }
          return;
        }
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') {
          event.preventDefault();
          advance();
        }
      }}
    >
      <div className="voice-stage__speaker">{current.seat} 号</div>
      <p className="voice-stage__text">{current.text}</p>
      <p className="voice-stage__hint">
        {audioBlocked
          ? '浏览器拦截了自动播放 · 点击 / Enter 开启声音 · '
          : preparing
            ? '正在准备声音… · '
            : '播放中 · '}
        还有 {queue.length} 条 · 点击 / Enter 继续
      </p>
      {audioBlocked ? (
        <button
          type="button"
          className="button"
          onClick={(event) => {
            event.stopPropagation();
            resumeBlockedAudio();
          }}
        >
          点击开启声音
        </button>
      ) : (
        <button
          type="button"
          className="button"
          onClick={(event) => {
            event.stopPropagation();
            advance();
          }}
        >
          下一条
        </button>
      )}
    </section>
  );
}
