/**
 * 发言规则（服务端入口）。
 *
 * 实现在 `src/shared/speech.ts`：前端限制与后端校验必须共用同一份判据（SEC-4），
 * 而客户端不许 import 服务端代码（ARCH 的依赖方向）。
 */
export {
  SPEECH_MAX_CHARS,
  SPEECH_TIMEOUT_MS,
  charCount,
  isWithinLimit,
  normalizeInput,
  remainingSeconds,
} from '@shared/speech';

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
