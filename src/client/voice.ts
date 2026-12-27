import type { SpeechPayload } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import { degradedSpeechSeqs, isPlayableSpeechSource, isSameGameEvent } from './voice-source';

/** 语音播报的一条公开发言。 */
export interface Announcement {
  seq: number;
  seat: number;
  text: string;
  kind: 'speech' | 'last-words' | 'wolf-chat';
  /** 舞台名牌旁的阶段标签（如「竞选发言 / 遗言 / 狼队讨论」）。 */
  label?: string;
}

/** 同一局的投影按序号累积。只播放他人的公开原话及存活狼的本队聊天。 */
export function announcementsFrom(
  ctx: ProjectedContext,
  selfSeat: number,
  gameId?: string,
): Announcement[] {
  const lines = new Map<number, Announcement>();
  const degradedSeqs = degradedSpeechSeqs(ctx, gameId);
  for (const event of [...ctx.publicEvents, ...ctx.privateEvents]) {
    if (!isSameGameEvent(event, gameId) || !Number.isSafeInteger(event.seq) || event.seq <= 0) {
      continue;
    }
    if (event.type === 'WOLF_CHAT_POSTED') {
      if (ctx.self.role !== 'wolf' || !ctx.self.alive || event.visibleTo !== 'wolves') continue;
    } else if (
      !['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS'].includes(event.type) ||
      event.visibleTo !== 'public'
    )
      continue;
    const { seat, text, speechSource } = event.payload as SpeechPayload;
    if (!isPlayableSpeechSource(speechSource)) continue;
    if (speechSource === undefined && degradedSeqs.has(event.seq)) continue;
    if (seat === selfSeat || !text?.trim() || lines.has(event.seq)) continue;
    lines.set(event.seq, {
      seq: event.seq,
      seat,
      text,
      kind:
        event.type === 'WOLF_CHAT_POSTED'
          ? 'wolf-chat'
          : event.type === 'LAST_WORDS'
            ? 'last-words'
            : 'speech',
      ...(event.type === 'SHERIFF_SPEECH' ? { label: '竞选发言' } : {}),
    });
  }
  return [...lines.values()].sort((a, b) => a.seq - b.seq);
}

/** 每个 AI 座位一个稳定的音色参数（浏览器合成器的音色/音高/语速）。 */
export function voiceStyleFor(seat: number): { rate: number; pitch: number } {
  const n = ((seat - 1) % 8) + 1;
  return {
    rate: 0.86 + ((n * 7) % 7) * 0.035,
    pitch: 0.82 + ((n * 5) % 9) * 0.035,
  };
}

export function speakAnnouncement(
  text: string,
  seat: number,
  voices: SpeechSynthesisVoice[],
  onEnd?: () => void,
): SpeechSynthesisUtterance | null {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    onEnd?.();
    return null;
  }
  const style = voiceStyleFor(seat);
  const utterance = new SpeechSynthesisUtterance(text);
  const chinese = voices.filter((voice) => voice.lang.toLowerCase().startsWith('zh'));
  const voice = chinese.length === 0 ? undefined : chinese[(seat - 1) % chinese.length];
  if (voice !== undefined) utterance.voice = voice;
  utterance.lang = voice?.lang ?? 'zh-CN';
  utterance.rate = style.rate;
  utterance.pitch = style.pitch;
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
  return utterance;
}
