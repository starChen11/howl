export const TIMEOUT_CAPTION = '（发言超时，没说完）';

/** 只使用导出视角已经放映的文字及实际编码的起止时刻。按实录字界分句，缺省按字数估时。 */
export interface TimedScene {
  start: number;
  end: number;
  actor?: string;
  title: string;
  day: number;
  kind: string;
  text: string;
  timeoutCaption?: boolean | undefined;
  edit?: string;
  chapter?: string;
  /** 可选的实录时间。第 i 个值为第 i 个可见字符的起点，末值为读完的时刻。 */
  boundaries?: readonly number[];
}

function label(s: TimedScene) {
  if (s.kind === 'afterword') return s.chapter;
  if (s.edit === 'lineup') return '参赛阵容';
  if (s.edit === 'brief') return '规则速览';
  if (s.start === 0) return '片头';
  if (s.title === '第一夜') return '九人入座';
  if (s.day === 1 && s.title === '狼队讨论') return '第 1 夜狼队讨论';
  if (s.title === '警长候选人') return '警长竞选';
  if (s.title === '入夜' && s.day > 1) return '第 ' + s.day + ' 夜';
  if (s.kind === 'thought' && s.title.startsWith('最后一刀')) return '最后一刀 · 内心 OS';
  if (s.title === '天亮公布') return '第 ' + s.day + ' 天发言';
  if (s.title === '警长归票' && s.kind === 'event') return '第 ' + s.day + ' 天归票';
  if (s.kind === 'reveal') return '身份揭晓';
  if (s.kind === 'question') return '赛后问答';
  if (s.kind === 'verdict') return '责任票选';
  if (s.kind === 'mvp') return '本局 MVP';
  return undefined;
}
function time(milliseconds: number) {
  const h = Math.floor(milliseconds / 3600000),
    m = Math.floor(milliseconds / 60000) % 60,
    s = Math.floor(milliseconds / 1000) % 60;
  return (
    [h, m, s].map((n) => String(n).padStart(2, '0')).join(':') +
    ',' +
    String(milliseconds % 1000).padStart(3, '0')
  );
}

const size = (s: string) => Array.from(s).length;
function lines(text: string, duration: number, boundaries?: readonly number[]) {
  const parts: string[] = [];
  // 每个换行在原音频上各占一个字界，等分好时间再合并显示空白。
  let rest = text.replace(/[\r\n]/g, ' ').trim();
  const total = Math.max(1, size(text));
  const at = (i: number) => boundaries?.[i] ?? (duration * i) / total;
  // 尽量在完整短句处换字幕，避免把座号和“号”拆开。
  while (size(rest) > 30) {
    const chars = Array.from(rest);
    let end = 26;
    for (let i = 26; i >= 10; i--) {
      // 尾句读得快时提前一个分句点，给它留下充足的阅读时间。
      if (boundaries && at(total) - at(total - chars.length + i) < 1.1) continue;
      if ('。！？!?，；：、'.includes(chars[i - 1] ?? '')) {
        end = i;
        break;
      }
    }
    if (/\d/.test(chars[end - 1] ?? '') && chars[end] === '号') end++;
    while ('。！？!?，；：、”」』）'.includes(chars[end] ?? ' ')) end++;
    parts.push(chars.slice(0, end).join(''));
    rest = chars.slice(end).join('');
  }
  if (rest) parts.push(rest);
  // 极短的片段或句尾依附到相邻字幕，避免一闪而过。
  while (parts.length > 1) {
    let offset = 0;
    const i = parts.findIndex((line) => {
      const start = offset;
      offset += size(line);
      return at(offset) - at(start) < 1.1;
    });
    if (i < 0) break;
    const first = Math.max(0, i - 1);
    parts.splice(first, 2, parts.slice(first, first + 2).join(''));
  }
  return parts;
}

export function timedText(list: TimedScene[]) {
  const chapters: [number, string][] = [];
  const cues: string[] = [];
  for (const [index, item] of list.entries()) {
    const name = label(item) ?? (list[index - 1]?.edit === 'brief' ? '对局开始' : undefined);
    if (name && !chapters.some((c) => c[1] === name)) chapters.push([item.start, name]);
    if (!item.actor) continue;
    const duration = item.end - item.start;
    const spoken = duration - (item.edit === 'excerpt' ? 0 : Math.min(0.3, duration / 5));
    const parts = lines(item.text, spoken, item.boundaries);
    const total = size(parts.join(''));
    let offset = 0;
    const actor =
      item.actor +
      (item.kind === 'thought'
        ? item.title.includes('复盘原话')
          ? '（心声 · 复盘原话）'
          : '（心声）'
        : '');
    const at = (position: number) =>
      time(
        Math.round(
          1000 * (item.start + (item.boundaries?.[position] ?? (spoken * position) / total)),
        ),
      );
    for (const part of parts) {
      const from = at(offset);
      offset += size(part);
      const note = item.timeoutCaption && offset === total ? '……\n' + TIMEOUT_CAPTION : '';
      cues.push(
        [
          cues.length + 1,
          from + ' --> ' + at(offset),
          actor + '　' + part.trim().replace(/ +/g, ' ') + note,
          '',
        ].join('\n'),
      );
    }
  }
  const plain =
    chapters.map(([t, n]) => time(Math.round(t * 1000)).slice(0, 8) + ' ' + n).join('\n') + '\n';
  return { chapters, plain, srt: cues.join('\n') };
}
