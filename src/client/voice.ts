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

/** 同一局的投影按序号累积。只播放他人的公开原话及存活狼的本队聊天。 */
export function announcementsFrom(ctx: ProjectedContext, selfSeat: number): Announcement[] {
  const lines = new Map<number, Announcement>();
  for (const event of [...ctx.publicEvents, ...ctx.privateEvents]) {
    if (event.type === 'WOLF_CHAT_POSTED') {
      if (ctx.self.role !== 'wolf' || !ctx.self.alive || event.visibleTo !== 'wolves') continue;
    } else if (
      !['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS'].includes(event.type) ||
      event.visibleTo !== 'public'
    )
      continue;
    const { seat, text } = event.payload as { seat: number; text?: string };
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
  const n = ((seat - 1) % 9) + 1;
  return {
    rate: 0.86 + ((n * 7) % 7) * 0.035,
    pitch: 0.82 + ((n * 5) % 9) * 0.035,
  };
}

export function speakAnnouncement(
  text: string,
  seat: number,
  voices: SpeechSynthesisVoice[],
  onEnd: () => void,
  language: 'ja' | 'zh',
): SpeechSynthesisUtterance | null {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    onEnd();
    return null;
  }
  const style = voiceStyleFor(seat);
  const utterance = new SpeechSynthesisUtterance(text);
  const available = voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
  const voice = available.length === 0 ? undefined : available[(seat - 1) % available.length];
  if (voice !== undefined) utterance.voice = voice;
  utterance.lang = voice?.lang ?? (language === 'ja' ? 'ja-JP' : 'zh-CN');
  utterance.rate = style.rate;
  utterance.pitch = style.pitch;
  utterance.onend = () => onEnd();
  utterance.onerror = () => onEnd();
  window.speechSynthesis.speak(utterance);
  return utterance;
}
