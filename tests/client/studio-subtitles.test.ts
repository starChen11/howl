import { describe, it, expect } from 'vitest';
import { timedText, type TimedScene } from '@shared/studio-subtitles';

describe('实际剪辑的配套文件', () => {
  it('保留段落换行所占的录音字界，区分原局心声与回答摘录', () => {
    const text = '我会再想想。\n\n我改票了。';
    const speech = {
      start: 0,
      end: 5,
      day: 4,
      kind: 'thought',
      title: '赛后心声 · 复盘原话',
      actor: 'DeepSeek',
      text,
      boundaries: Array.from({ length: text.length + 1 }, (_, i) => i / 4),
    };
    const { srt } = timedText([speech]);
    expect(srt).toContain('00:00:00,000 --> 00:00:03,250');
    expect(srt).toContain('DeepSeek（心声 · 复盘原话）　我会再想想。 我改票了。');
  });

  it('超时只在末条字幕另起一行提示，不计入配音字界', () => {
    const text = '第一轮她原本要投给我，听完下一位的解释改了主意。今晚我想先听听她怎么说，除非';
    const line = {
      start: 0,
      end: 8,
      kind: 'speech',
      day: 1,
      actor: 'DeepSeek',
      title: '轮流发言',
      text,
      boundaries: Array.from({ length: text.length + 1 }, (_, i) => i / 6),
    };
    const original = timedText([line]);
    const marked = timedText([{ ...line, timeoutCaption: true }]);
    expect(marked.srt).toBe(original.srt.trimEnd() + '……\n（发言超时，没说完）\n');
  });

  it('字幕只引用当前镜头，标出独白，按实际时长分句，章节不提前写出胜方', () => {
    const first: TimedScene = {
      start: 0,
      end: 4.5,
      day: 1,
      kind: 'event',
      title: '片头',
      text: '导语',
    };
    const speech: TimedScene = {
      ...first,
      kind: 'speech',
      start: 4.5,
      end: 14.25,
      actor: '柚希',
      title: '轮流发言',
      text: '刚才投给我的那些人都在等我说那句期待已久的回答8号，你为什么又改票了？',
    };
    const { srt, plain } = timedText([
      first,
      speech,
      { ...first, kind: 'thought', start: 14.25, end: 16, actor: '雪音', text: '我还得再想想。' },
      { ...first, kind: 'reveal', start: 16, end: 22, title: '好人阵营获胜', text: '游戏结束' },
    ]);
    expect(plain).toBe('00:00:00 片头\n00:00:16 身份揭晓\n');
    expect(srt).toContain('00:00:04,500 --> ');
    expect(srt).toContain('00:00:13,950');
    expect(srt).toContain('8号');
    expect(srt).toContain('雪音（心声）　我还得再想想。');
    expect(srt).not.toContain('游戏结束');
    expect(srt.match(/柚希/g)).toHaveLength(2);
  });
  it('不把插入的预告和结算结果当作同一段，没有发言的版本也有章节', () => {
    const f = { start: 0, end: 3, kind: 'event', day: 1, title: '导语', text: '导语' };
    const empty = timedText([f, { ...f, kind: 'reveal', start: 3799.7, end: 3805 }]);
    expect(empty.srt).toBe('');
    expect(empty.plain).toContain('01:03:19 身份揭晓');
  });
});
