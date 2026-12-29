import { SCRIPTED_LINES_JA } from '@shared/scripted-lines';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useMusicPlayer } from '../audio/MusicControl';
import type { ApiClient } from '../api';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import type { Announcement } from '../voice';
import { speakAnnouncement } from '../voice';
import { dialoguePlayer, prepareDialogue } from '../voice-audio';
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
  line: Announcement,
  characters: CharacterAssignment | undefined,
): Promise<Blob | null> {
  const { seq } = line;
  let request = cache.get(seq);
  if (request === undefined) {
    request = api
      .voiceAudio(gameId, seq)
      .then((blob) => prepareDialogue(blob, characterForSeat(characters, line.seat).id))
      .catch(() => null);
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
  offlineDemo = true,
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
  /** 服务端启用角色日语配音。合成失败只跳过当前句。 */
  ttsEnabled?: boolean;
  /** 仅无云端配置的离线演示保留浏览器语音。 */
  offlineDemo?: boolean;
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
  // 当前投影覆盖完整可见历史。只保存已经消耗到的序号，下一句和余数来自同一份列表。
  // 出局后私聊从投影的播报列表移除，当前句和预取的队列一同生效。
  const last = announcements.at(-1)?.seq ?? 0;
  const [through, setThrough] = useState(last);
  const pending = useMemo(
    () => announcements.filter((line) => line.seq > through),
    [announcements, through],
  );
  const current = pending[0] ?? null;
  const latest = useRef(last);
  const [preparing, setPreparing] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCache = useRef<VoiceAudioCache>(new Map());
  const resume = useRef<(() => void) | null>(null);
  const token = useRef(0);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;

  useLayoutEffect(() => {
    latest.current = last;
    onActiveChange(current !== null, current ? undefined : through);
    onCurrentChange(current);
  }, [current, last, through, onActiveChange, onCurrentChange]);

  useEffect(() => {
    return () => {
      onActiveChange(false);
      onCurrentChange(null);
    };
  }, [onActiveChange, onCurrentChange]);

  function complete(seq: number) {
    setThrough((previous) => Math.max(seq, previous));
  }

  // 序号相同的轮询和追加台词不能中止当前音频，也不能多报一次播放完成。
  const playing = current?.seq;
  const music = useMusicPlayer();
  useEffect(() => {
    if (playing === undefined) report('played');
  }, [playing]);

  useEffect(() => {
    const cache = audioCache.current;
    return () => cache.clear();
  }, [gameId]);

  useEffect(() => {
    if (current === null) return;
    report('playing', current.seq);
    setPreparing(false);
    setAudioBlocked(false);
    const heartbeat = setInterval(() => report('playing', current.seq), 5_000);
    const local = ++token.current;
    const live = () => local === token.current;
    let audio: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    let utterance: SpeechSynthesisUtterance | null = null;
    const finish = () => {
      if (!live()) return;
      music?.duck(false);
      if (autoAdvanceRef.current) complete(current.seq);
    };
    const unavailable = () => {
      if (!live()) return;
      report('off');
      complete(latest.current);
    };
    const skipFailed = () => {
      if (!live()) return;
      token.current++;
      resume.current = null;
      audio?.pause();
      setPreparing(false);
      setAudioBlocked(false);
      complete(current.seq);
    };
    const playOffline = () => {
      try {
        const japanese = Object.hasOwn(SCRIPTED_LINES_JA, current.text)
          ? SCRIPTED_LINES_JA[current.text]
          : undefined;
        const profile = characterForSeat(characters, current.seat);
        music?.duck(true);
        utterance = speakAnnouncement(
          japanese ?? current.text,
          Number(profile.id.slice(-2)),
          window.speechSynthesis?.getVoices() ?? [],
          finish,
          japanese === undefined ? 'zh' : 'ja',
        );
      } catch {
        utterance = null;
      }
      if (utterance === null) unavailable();
      else utterance.onerror = unavailable;
    };
    if (ttsEnabled && typeof api.voiceAudio === 'function') {
      setPreparing(true);
      const request = voiceAudioFor(audioCache.current, api, gameId, current, characters);
      audioCache.current.delete(current.seq);
      void request
        .then((blob) => {
          if (!live()) return;
          if (blob === null) {
            skipFailed();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          const sound = dialoguePlayer(objectUrl, characterForSeat(characters, current.seat).id);
          audio = sound;
          audioRef.current = sound;
          sound.onended = finish;
          sound.onerror = skipFailed;
          setPreparing(false);
          let starting = false;
          const play = async () => {
            if (!live() || starting) return;
            starting = true;
            try {
              music?.duck(true);
              await sound.play();
              if (live()) setAudioBlocked(false);
            } catch (error) {
              if (!live()) return;
              music?.duck(false);
              if (isAutoplayBlocked(error)) setAudioBlocked(true);
              else skipFailed();
            } finally {
              starting = false;
            }
          };
          resume.current = () => void play();
          void play();
        })
        .catch(skipFailed);
    } else if (!ttsEnabled && offlineDemo) playOffline();
    else skipFailed();
    return () => {
      token.current++;
      music?.duck(false);
      clearInterval(heartbeat);
      resume.current = null;
      if (utterance !== null) window.speechSynthesis?.cancel();
      if (audio !== null) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [api, playing, gameId, ttsEnabled, offlineDemo, music]);

  useEffect(() => {
    if (!ttsEnabled || typeof api.voiceAudio !== 'function') return;
    const cache = audioCache.current;
    const next = pending.slice(1, 3);
    for (const seq of cache.keys()) if (!next.some((line) => line.seq === seq)) cache.delete(seq);
    for (const line of next) void voiceAudioFor(cache, api, gameId, line, characters);
  }, [api, gameId, pending, ttsEnabled]);

  useEffect(() => {
    if (!autoAdvance || playing === undefined) return;
    if (ttsEnabled || !offlineDemo) return;
    const timer = setInterval(() => {
      if (window.speechSynthesis?.speaking !== true) complete(playing);
    }, 500);
    return () => clearInterval(timer);
  }, [autoAdvance, playing, ttsEnabled, offlineDemo]);

  useEffect(() => {
    return () => {
      report('off');
    };
  }, [api, gameId]);

  function stopActivePlayback() {
    token.current++;
    setAudioBlocked(false);
    audioRef.current?.pause();
    audioRef.current = null;
    window.speechSynthesis?.cancel();
  }
  function advance() {
    if (!current) return;
    stopActivePlayback();
    complete(current.seq);
  }
  function skipRound() {
    stopActivePlayback();
    complete(last);
  }

  return (
    <GalgameStage
      current={current}
      highlighted={current !== null && current.seq === highlightSeq}
      queueLength={Math.max(0, pending.length - 1)}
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
      onResumeBlocked={() => resume.current?.()}
      {...(onMuteToggle === undefined ? {} : { onMuteToggle })}
      {...(onAutoAdvanceToggle === undefined ? {} : { onAutoAdvanceToggle })}
    />
  );
}
