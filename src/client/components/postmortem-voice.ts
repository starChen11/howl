import { useCallback, useEffect, useRef, useState } from 'react';

import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { dialoguePlayer, prepareDialogue } from '../voice-audio';

export type PostmortemVoiceAudio = (seat: number, text: string) => Promise<Blob | null>;

type VoiceLine = { id: number; seat: number; text: string };

/**
 * RFC-031：赛后拷问的问答语音队列。
 *
 * 按同局的角色分配播放，合成或播放失败则保留中文记录并继续下一句。
 * 一次只播一条，上一条结束才播下一条；卸载或关闭语音时取消并清理。
 */
export function usePostmortemVoice(
  voiceEnabled: boolean,
  characters: CharacterAssignment,
  voiceAudio?: PostmortemVoiceAudio,
): (seat: number, text: string) => void {
  const [queue, setQueue] = useState<VoiceLine[]>([]);
  const [current, setCurrent] = useState<VoiceLine | null>(null);
  const nextId = useRef(0);
  const enabled = useRef(voiceEnabled);
  enabled.current = voiceEnabled;
  const audioRequest = useRef(voiceAudio);
  audioRequest.current = voiceAudio;

  const speak = useCallback((seat: number, text: string) => {
    if (!enabled.current) return;
    nextId.current += 1;
    setQueue((previous) => [...previous, { id: nextId.current, seat, text }]);
  }, []);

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
    const finish = () => {
      if (!cancelled) setCurrent(null);
    };
    const request = audioRequest.current;
    const id = characterForSeat(characters, current.seat).id;
    void Promise.resolve()
      .then(() => request?.(current.seat, current.text))
      .then((blob) => (cancelled ? null : prepareDialogue(blob ?? null, id)))
      .then((blob) => {
        if (cancelled) return;
        if (blob === null) return finish();
        objectUrl = URL.createObjectURL(blob);
        audio = dialoguePlayer(objectUrl, id);
        audio.onended = finish;
        audio.onerror = finish;
        return audio.play();
      })
      .catch(finish);

    return () => {
      cancelled = true;
      if (audio !== null) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [current, voiceEnabled, characters]);

  return speak;
}
