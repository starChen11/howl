import { useCallback, useEffect, useRef, useState } from 'react';

import { useMusicPlayer } from '../audio/MusicControl';
import { characterForSeat, type CharacterAssignment } from '../characters/roster';
import { dialoguePlayer, prepareDialogue } from '../voice-audio';
import type { PostmortemEntry } from './PostmortemPanel';

export type PostmortemVoiceAudio = (seat: number, text: string) => Promise<Blob | null>;

type VoiceLine = { seat: number; text: string; entry?: PostmortemEntry };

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
) {
  const [queue, setQueue] = useState<VoiceLine[]>([]);
  const music = useMusicPlayer();
  const current = voiceEnabled ? queue[0] : undefined;
  const enabled = useRef(voiceEnabled);
  enabled.current = voiceEnabled;
  const audioRequest = useRef(voiceAudio);
  audioRequest.current = voiceAudio;

  const speak = useCallback((line: VoiceLine) => {
    if (!enabled.current) return;
    setQueue((previous) => [...previous, line]);
  }, []);

  useEffect(() => {
    if (!voiceEnabled) setQueue([]);
  }, [voiceEnabled]);

  useEffect(() => {
    if (current === undefined) return;
    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    const finish = () => {
      if (!cancelled) setQueue((lines) => (lines[0] === current ? lines.slice(1) : lines));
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
        music?.duck(true);
        return audio.play();
      })
      .catch(finish);

    return () => {
      cancelled = true;
      music?.duck(false);
      if (audio !== null) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [current, characters, music]);

  return { speak, current };
}
