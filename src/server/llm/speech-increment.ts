/**
 * 从**尚未完成的 JSON**里提取 `speech` 字段的增量。
 *
 * 模型是一边生成 JSON、一边被消费的；`speech` 可能只写到一半。
 * 这里只解码已经完整的转义序列，返回相对上次新增的文本。
 */
export function extractSpeechIncrement(content: string, state: { emitted: number }): string {
  const key = content.indexOf('"speech"');
  if (key < 0) return '';
  const colon = content.indexOf(':', key + 8);
  if (colon < 0) return '';
  let start = colon + 1;
  while (start < content.length && /\s/.test(content[start] ?? '')) start += 1;
  if (content[start] !== '"') return '';
  start += 1;

  let raw = '';
  let escaped = false;
  for (let index = start; index < content.length; index += 1) {
    const char = content[index] ?? '';
    if (escaped) {
      if (char === 'u') {
        const hex = content.slice(index + 1, index + 5);
        if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) break;
        raw += `\\u${hex}`;
        index += 4;
        escaped = false;
        continue;
      }
      raw += `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') break;
    raw += char;
  }

  let decoded: string;
  try {
    decoded = JSON.parse(`"${raw}"`) as string;
  } catch {
    return '';
  }
  if (decoded.length <= state.emitted) return '';
  const addition = decoded.slice(state.emitted);
  state.emitted = decoded.length;
  return addition;
}
