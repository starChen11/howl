import { describe, it, expect } from 'vitest';
import { timedText, type TimedScene } from '@shared/studio-subtitles';

describe('实际剪辑的配套文件', () => {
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
