/** 制作命令专用。顺序重放本局已确认的动作和赛后结果，不保存提示、原始响应、配置或会话。 */
export interface RecordingJournal {
  gameId: string;
  seed: number;
  started: number;
  read<T>(key: string): T | undefined;
  append(key: string, value: unknown): void;
  sync(): void;
  checkEnd(): void;
}

/** 仅在解析及校验成功以后落盘。 */
export async function capture<T>(
  journal: RecordingJournal | undefined,
  key: string,
  generate: () => Promise<T>,
): Promise<T> {
  const previous = journal?.read<T>(key);
  if (previous !== undefined) return previous;
  const result = await generate();
  journal?.append(key, result);
  return result;
}
