/** 只使用导出视角已经放映的文字及实际编码的起止时刻。句内按字数估时，不做日语转写。 */
export interface TimedScene {
  start: number;
  end: number;
  actor?: string;
  title: string;
  day: number;
  kind: string;
  text: string;
  edit?: string;
}

function label(s: TimedScene) {
  if (s.edit === 'lineup') return '参赛阵容';
  if (s.edit === 'brief') return '规则速览';
  if (s.start === 0) return '片头';
  if (s.title === '第一夜') return '九人入座';
  if (s.title === '警长候选人') return '警长竞选';
  if (s.title === '入夜' && s.day > 1) return '第 ' + s.day + ' 夜';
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
function lines(text: string, duration: number) {
  const parts: string[] = [];
  let rest = text.replace(/[\r\n]+/g, ' ').trim();
  // 尽量在完整短句处换字幕，避免把座号和“号”拆开。
  while (size(rest) > 30) {
    const chars = Array.from(rest);
    let end = 26;
    for (let i = 26; i >= 10; i--) {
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
    const i = parts.findIndex((line) => (duration * size(line)) / Math.max(1, size(text)) < 1.1);
    if (i < 0) break;
    const at = i === 0 ? 0 : i - 1;
    parts.splice(at, 2, parts.slice(at, at + 2).join(''));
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
    const parts = lines(item.text, spoken);
    const total = size(parts.join(''));
    let offset = 0;
    const actor = item.actor + (item.kind === 'thought' ? '（心声）' : '');
    const at = (position: number) =>
      time(Math.round(1000 * (item.start + (spoken * position) / total)));
    for (const part of parts) {
      const from = at(offset);
      offset += size(part);
      cues.push([cues.length + 1, from + ' --> ' + at(offset), actor + '　' + part, ''].join('\n'));
    }
  }
  const plain =
    chapters.map(([t, n]) => time(Math.floor(t) * 1000).slice(0, 8) + ' ' + n).join('\n') + '\n';
  return { chapters, plain, srt: cues.join('\n') };
}
