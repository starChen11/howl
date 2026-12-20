import type { ProjectedContext } from '@shared/project';

/** 语音播报的一条公开发言。 */
export interface Announcement {
  seq: number;
  seat: number;
  text: string;
  kind: 'speech' | 'last-words' | 'wolf-chat';
  /** 舞台名牌旁的阶段标签（如「竞选发言 / 遗言 / 狼队讨论」）。 */
  label?: string;
}

/** 从公开事件和自己可见的狼聊里取发言；玩家自己的输入不播。 */
export function announcementsFrom(ctx: ProjectedContext, selfSeat: number): Announcement[] {
  return [...ctx.publicEvents, ...ctx.privateEvents]
    .filter(
      (event) =>
        (event.type === 'SPEECH' ||
          event.type === 'SHERIFF_SPEECH' ||
          event.type === 'LAST_WORDS' ||
          event.type === 'WOLF_CHAT_POSTED') &&
        (event.payload as { seat: number }).seat !== selfSeat,
    )
    .map((event) => ({
      seq: event.seq,
      seat: (event.payload as { seat: number }).seat,
      text: (event.payload as { text?: string; seat: number }).text ?? '',
      kind:
        event.type === 'WOLF_CHAT_POSTED'
          ? ('wolf-chat' as const)
          : event.type === 'LAST_WORDS'
            ? ('last-words' as const)
            : ('speech' as const),
      ...(event.type === 'SHERIFF_SPEECH' ? { label: '竞选发言' } : {}),
    }))
    .filter((entry) => entry.text.trim() !== '')
    .sort((a, b) => a.seq - b.seq);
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
