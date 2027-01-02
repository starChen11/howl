/** 局内发言按原文提交，字数仅用于显示。 */
export { SPEECH_TIMEOUT_MS, charCount, normalizeInput, remainingSeconds } from '@shared/speech';

/** 需要「说一句话」的相位。AI 的流式输出与降级都按这一集合判断。 */
const SPEECH_PHASES: ReadonlySet<string> = new Set<string>([
  'DAY_SPEECH',
  'DAY_LAST_WORDS',
  'DAY_PK_SPEECH',
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_FINAL_SPEECH',
]);

/** 该相位是否靠「发言」推进（含竞选发言与警长归票发言）。 */
export function isSpeechPhase(phase: string): boolean {
  return SPEECH_PHASES.has(phase);
}
