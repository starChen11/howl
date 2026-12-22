import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { ApiClient } from '../api';
import type { CharacterAssignment } from '../characters/roster';
import type { Announcement } from '../voice';
import { speakAnnouncement } from '../voice';
import { GalgameStage, type LiveStreamLine } from './GalgameStage';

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
 * Galgame 式语音队列与门闸控制器（RFC-025 / RFC-027 / RFC-033 §2.4）。
 *
 * 原封不动保留 `VoiceGate` 心跳（5 秒 `playing`）、队列空 `played`、失败/卸载 `off`
 * 与 `onActiveChange` / `onCurrentChange` 契约；视觉渲染交由 `GalgameStage`。
 */
export function VoiceStage({
  gameId,
  api,
  announcements,
  highlightSeq,
  phase,
  phaseHint,
  autoAdvance = true,
  ttsEnabled = false,
  characters,
  thinkingSeat = null,
  liveStream = null,
  selfExposedSeat = null,
  onMuteToggle,
  onAutoAdvanceToggle,
  onActiveChange,
  onCurrentChange,
}: {
  gameId: string;
  api: ApiClient;
  announcements: Announcement[];
  highlightSeq?: number | null;
  /** 当前公开阶段（仅用于公开表情差分映射）。 */
  phase?: string;
  phaseHint?: string;
  /** 默认播完自动去下一条；设置或舞台工具栏可以切换。 */
  autoAdvance?: boolean;
  /** 服务端已启用云端 TTS；旧服务端/未配置时走浏览器 speechSynthesis。 */
  ttsEnabled?: boolean;
  /** 当前对局的 9 位萌系角色映射（缺省时按座位号确定性兜底）。 */
  characters?: CharacterAssignment;
  /** 当前正在思考的席位号，用于舞台空闲态展示萌系思考气泡。 */
  thinkingSeat?: number | null;
  /** 尚未提交的实时 SSE 流式发言，用于在舞台直接逐字呈现（UI-3 / AC-7）。 */
  liveStream?: LiveStreamLine | null;
  /** 最近公开自曝的席位号。 */
  selfExposedSeat?: number | null;
  onMuteToggle?: () => void;
  onAutoAdvanceToggle?: () => void;
  /** 清空时附上已处理的末条序号，卸载时不附序号。 */
  onActiveChange: (active: boolean, through?: number) => void;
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
  // 首次挂载只记下已有历史。从下一批新台词开始播。
  const seen = useRef(announcements.at(-1)?.seq ?? 0);
  const token = useRef(0);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;

  useEffect(() => {
    const last = announcements.at(-1)?.seq ?? 0;
    const fresh = announcements.filter((item) => item.seq > seen.current);
    if (last > seen.current) seen.current = last;
    if (fresh.length > 0) setQueue((previous) => [...previous, ...fresh]);
  }, [announcements]);

  useLayoutEffect(() => {
    if (current === null && queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    }
  }, [current, queue]);

  useLayoutEffect(() => {
    if (current !== null) {
      onActiveChange(true);
      onCurrentChange(current);
    } else if (queue.length === 0) {
      // 注意：current===null 且 queue 非空只是「正在提升下一条」的中间 commit。
      // 这时不能先报 false，否则 App 会闪出输入区并提前发 turnStatus('ready')。
      onActiveChange(false, seen.current);
      onCurrentChange(null);
    }
  }, [current, queue.length, onActiveChange, onCurrentChange]);

  useEffect(() => {
    return () => {
      onActiveChange(false);
      onCurrentChange(null);
    };
  }, [onActiveChange, onCurrentChange]);

  // 队列长度不能放进播报 effect 的依赖，避免切换下一条时重播同一句。
  useEffect(() => {
    if (current === null && queue.length === 0) report('played');
  }, [current, queue.length]);

  // 预取队列后两条云端音频，盖住串行合成耗时。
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
        report('off');
        setQueue([]);
        setCurrent(null);
      } else {
        utterance.onerror = () => {
          if (cancelled || local !== token.current) return;
          report('off');
          setQueue([]);
          setCurrent(null);
        };
      }
    };
    if (ttsEnabled && typeof api.voiceAudio === 'function') {
      setPreparing(true);
      const request = voiceAudioFor(audioCache.current, api, gameId, current.seq);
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

  const stopActivePlayback = () => {
    token.current += 1;
    blockedRef.current = false;
    setAudioBlocked(false);
    audioRef.current?.pause();
    audioRef.current = null;
    window.speechSynthesis?.cancel();
  };

  const advance = () => {
    stopActivePlayback();
    if (queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    } else {
      setCurrent(null);
    }
  };

  /** 快进本轮：停止当前句并清空队列，触发 `current===null && queue.length===0 → played` 放行。 */
  const skipRound = () => {
    stopActivePlayback();
    setQueue([]);
    setCurrent(null);
  };

  const resumeBlockedAudio = () => {
    const audio = audioRef.current;
    if (audio === null) return;
    void audio.play().then(
      () => {
        if (audioRef.current !== audio) return;
        blockedRef.current = false;
        setAudioBlocked(false);
      },
      (error: unknown) => {
        if (audioRef.current !== audio || isAutoplayBlocked(error)) return;
        setAudioBlocked(false);
      },
    );
  };

  // 上一句刚结束到下一句接手之间，仍然展示队首。插入空舞台会让窄横屏裁掉外层滚动位置。
  const visible = current ?? queue[0] ?? null;
  return (
    <GalgameStage
      current={visible}
      highlighted={visible !== null && visible.seq === highlightSeq}
      queueLength={current ? queue.length : Math.max(0, queue.length - 1)}
      preparing={preparing}
      audioBlocked={audioBlocked}
      autoAdvance={autoAdvance}
      {...(phase === undefined ? {} : { phase })}
      {...(phaseHint === undefined ? {} : { phaseHint })}
      {...(characters === undefined ? {} : { characters })}
      thinkingSeat={thinkingSeat}
      liveStream={liveStream}
      selfExposedSeat={selfExposedSeat}
      onAdvance={advance}
      onSkipRound={skipRound}
      onResumeBlocked={resumeBlockedAudio}
      {...(onMuteToggle === undefined ? {} : { onMuteToggle })}
      {...(onAutoAdvanceToggle === undefined ? {} : { onAutoAdvanceToggle })}
    />
  );
}
