import { useCallback, useEffect, useRef, useState } from 'react';

import { speakAnnouncement } from '../voice';

export type PostmortemVoiceAudio = (seat: number, text: string) => Promise<Blob | null>;

type VoiceLine = { id: number; seat: number; text: string };

/**
 * RFC-031：赛后拷问的问答语音队列。
 *
 * 优先向服务端要同局同席的云端音频（voiceAudio），播放成功不碰浏览器语音；
 * 没有回调 / null / 抛错 / audio.onerror / 自动播放被拒都回退 speakAnnouncement。
 * 一次只播一条，上一条结束才播下一条；卸载或关闭语音时取消并清理。
 */
export function usePostmortemVoice(
  voiceEnabled: boolean,
  voiceAudio?: PostmortemVoiceAudio,
): (seat: number, text: string) => void {
  const [queue, setQueue] = useState<VoiceLine[]>([]);
  const [current, setCurrent] = useState<VoiceLine | null>(null);
  const nextId = useRef(0);
  const audioRequest = useRef(voiceAudio);
  audioRequest.current = voiceAudio;

  const speak = useCallback(
    (seat: number, text: string) => {
      if (!voiceEnabled) return;
      nextId.current += 1;
      setQueue((previous) => [...previous, { id: nextId.current, seat, text }]);
    },
    [voiceEnabled],
  );

  useEffect(() => {
    if (!voiceEnabled) {
      setQueue((previous) => (previous.length === 0 ? previous : []));
      setCurrent(null);
      return;
    }
    if (current === null && queue.length > 0) {
      const [next, ...rest] = queue;
      setCurrent(next ?? null);
      setQueue(rest);
    }
  }, [current, queue, voiceEnabled]);

  useEffect(() => {
    if (!voiceEnabled || current === null) return;
    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    let utterance: SpeechSynthesisUtterance | null = null;
    let fellBack = false;

    const finish = () => {
      if (!cancelled) setCurrent(null);
    };
    const speakInBrowser = () => {
      if (cancelled || fellBack) return;
      fellBack = true;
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
      if (utterance === null) finish();
    };

    const request = audioRequest.current;
    if (request === undefined) {
      speakInBrowser();
    } else {
      void Promise.resolve()
        .then(() => request(current.seat, current.text))
        .catch(() => null)
        .then((blob) => {
          if (cancelled) return;
          if (blob === null) {
            speakInBrowser();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          audio = new Audio(objectUrl);
          audio.onended = finish;
          audio.onerror = speakInBrowser;
          void audio.play().catch(() => speakInBrowser());
        });
    }

    return () => {
      cancelled = true;
      if (utterance !== null) window.speechSynthesis?.cancel();
      if (audio !== null) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [current, voiceEnabled]);

  return speak;
}
