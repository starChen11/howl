import { describe, expect, it } from 'vitest';
import {
  captionAt,
  durationOf,
  HOLD,
  LEAD,
  SAMPLE_RATE,
  Soundtrack,
  type Segment,
} from '@client/studio/media';
import { timedText } from '@shared/studio-subtitles';
import { matchMandarin } from '../../scripts/episode/render';

const first = '先等一等，上一位还没有开口回答。';
const second = '她发完言以后你才提问，怎么回答呢？';
const text = first + second;
function shot(): Segment {
  return {
    scene: {
      day: 1,
      night: false,
      kind: 'speech',
      marker: crypto.randomUUID(),
      seat: 2,
      title: '轮流发言',
      text,
      out: [],
    },
    cast: [],
    part: 'game',
    path: '/demo',
  };
}
const pcm = { sampleRate: SAMPLE_RATE, numberOfChannels: 1, duration: 10 } as AudioBuffer;
const starts = Array.from({ length: text.length + 1 }, (_, i) =>
  i < first.length ? 0.1 + (i * 7.9) / first.length : 8 + ((i - first.length) * 2) / second.length,
);
const take = { seat: 2, text, starts };

describe('中文配音交付', () => {
  it('复用已处理的干声，翻页和外挂字幕都跟随实录停顿，片头留白只算一次', async () => {
    const s = shot();
    matchMandarin(s, take, pcm);
    const dry = await new Soundtrack(new AbortController().signal).get(s);
    expect(dry).toBe(pcm);
    if (!s.mandarin) throw Error('应已绑定本句的中文干声');
    const { boundaries } = s.mandarin;
    const lengths = [first.length, second.length];
    const duration = durationOf(s.scene, dry);
    expect(duration).toBeGreaterThanOrEqual(LEAD + pcm.duration + HOLD);
    expect(captionAt(lengths, 7, duration).page).toBe(1);
    expect(captionAt(lengths, LEAD + 7.99, duration, HOLD, boundaries).page).toBe(0);
    expect(captionAt(lengths, LEAD + 8, duration, HOLD, boundaries).page).toBe(1);
    const { srt } = timedText([
      { ...s.scene, start: 2, end: 2 + duration, actor: 'Claude', boundaries },
    ]);
    expect(srt).toContain('00:00:02,280 --> 00:00:10,180\nClaude　' + first);
    expect(srt).toContain('00:00:10,180 --> 00:00:12,180\nClaude　' + second);
    expect(starts[0]).toBe(0.1);
  });

  it('不能把旧声轨、错座、改稿、缺段或失效时间混入本次导出', () => {
    const s = shot();
    for (const v of [null, { ...take, seat: 3 }, { ...take, text: second + first }]) {
      expect(() => matchMandarin(s, v, pcm)).toThrow('发言人');
    }
    expect(() => matchMandarin(s, take)).toThrow('缺失');
    for (const bad of [
      starts.slice(1),
      [-1, ...starts.slice(1)],
      [1, ...starts.slice(1)],
      [NaN, ...starts.slice(1)],
      [...starts.slice(0, -1), 11],
    ]) {
      expect(() => matchMandarin(s, { ...take, starts: bad }, pcm)).toThrow('时间标记');
    }
    expect(() => matchMandarin(s, take, { ...pcm, numberOfChannels: 2 })).toThrow('格式');
    s.scene.audio = crypto.randomUUID();
    expect(() => matchMandarin(s, take, pcm)).toThrow('台词');
    expect(s.mandarin).toBeUndefined();
    const event = shot();
    event.scene.kind = 'event';
    delete event.scene.seat;
    matchMandarin(event, null);
    expect(event.mandarin).toBeUndefined();
  });

  it('实录收尾较快时，把上一个短分句留到下一条字幕。章节消除累加小数误差', () => {
    const prefix = '昨天我确实投了她，今天这张票我认。';
    const tail = '不过我还想再问，为什么是我呀？';
    const words = prefix + tail;
    const boundaries = Array.from({ length: words.length + 1 }, (_, i) =>
      i <= prefix.length ? (3 * i) / prefix.length : 3 + (1.6 * (i - prefix.length)) / tail.length,
    );
    const { srt, plain } = timedText([
      {
        ...shot().scene,
        title: '入夜',
        day: 3,
        text: words,
        actor: 'Doubao',
        boundaries,
        start: 405.99999999999994,
        end: 412,
      },
    ]);
    expect(plain).toBe('00:06:46 第 3 夜\n');
    expect(srt).toContain('00:06:49,000 --> 00:06:50,600\nDoubao　' + tail);
  });
  it('同人独白短停顿，结尾留足读卡时间，连续同一章节只列一次', () => {
    const { scene } = shot();
    const first = { number: 1, total: 3, chapter: '制作后记' };
    const last = { ...first, number: 3, chapter: '下期你来选' };
    const main = durationOf(scene, pcm);
    const short = durationOf(scene, pcm, 6, first);
    expect(short).toBeGreaterThan(LEAD + pcm.duration);
    expect(short).toBeLessThan(main);
    expect(durationOf(scene, pcm, 6, last)).toBeGreaterThan(main);
    const { plain, srt } = timedText(
      [first, first, last].map(({ chapter }, i) => ({
        ...scene,
        kind: 'afterword',
        title: '警长候选人',
        actor: 'GPT',
        chapter,
        text: '谢谢你们。',
        start: i * 5,
        end: i * 5 + 5,
      })),
    );
    expect(plain).toBe('00:00:00 制作后记\n00:00:10 下期你来选\n');
    expect(srt.match(/GPT　谢谢你们。/g)).toHaveLength(3);
  });
});
