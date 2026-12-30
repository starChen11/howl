import { afterEach, expect, it, vi } from 'vitest';
import { CROSSFADE, DUCK, MUSIC } from '@client/audio/music';
import { durationOf, LEAD, SAMPLE_RATE, type Segment } from '@client/studio/media';
import { FilmMix, OUTPUT_RATE } from '@client/studio/mix';

afterEach(() => {
  vi.unstubAllGlobals();
});

const day: Segment = {
  part: 'game',
  path: '/film',
  cast: [],
  scene: {
    kind: 'event',
    title: '天亮',
    text: '',
    marker: crypto.randomUUID(),
    day: 1,
    night: false,
    out: [],
  },
};
const night: Segment = { ...day, scene: { ...day.scene, night: true } };
const review: Segment = { ...night, part: 'review' };

it('片头重用完整公开录音时，按人声长度给足时间，即使背景是夜间也不能按短公告截断', () => {
  const scene = {
    ...night.scene,
    seat: 1 as const,
    title: '本局片段',
    text: '今天你会把票投给谁？',
    cut: { kind: 'teaser' as const },
  };
  const audio = { duration: 13.52 };
  for (const kind of ['event', 'speech'] as const) {
    const seconds = durationOf({ ...scene, kind }, audio);
    expect(seconds).toBeCloseTo(LEAD + audio.duration + 0.75, 3);
  }
});

// 每首曲子用不同电平的短循环代替，可直接检查镜头拼接点的左右声道。
function audio() {
  vi.stubGlobal(
    'AudioBuffer',
    class {
      constructor({ length, numberOfChannels, sampleRate }: AudioBufferOptions) {
        const channels = Array.from(
          { length: numberOfChannels ?? 1 },
          () => new Float32Array(length),
        );
        return {
          length,
          numberOfChannels: channels.length,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: (i: number) => channels[i],
        };
      }
    },
  );
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData(bytes: ArrayBuffer) {
        const level = (new Uint8Array(bytes)[0] ?? 0) / 10;
        const buffer = new AudioBuffer({
          numberOfChannels: 2,
          length: 1000,
          sampleRate: OUTPUT_RATE,
        });
        buffer.getChannelData(0).fill(level);
        buffer.getChannelData(1).fill(-level);
        return buffer;
      }
    },
  );
  const fetch = vi.fn(
    async (url: string) =>
      new Response(new Uint8Array([url === MUSIC.day.src ? 2 : url === MUSIC.night.src ? 4 : 6])),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('同曲跨镜头循环，昼夜按可见画面交叉淡化，结算切到复盘，片尾收束到静音', async () => {
  const fetch = audio();
  const mix = new FilmMix(0.5, new AbortController().signal);
  const render = async (s: Segment, ending = false) =>
    (await mix.block(s, 4, undefined, ending)).getChannelData(0);
  const first = await render(day);
  expect(first[0]).toBe(0);
  expect(first.at(-1)).toBeCloseTo(0.1);
  expect((await render(day))[0]).toBeCloseTo(0.1);
  const toNight = await render(night);
  expect(toNight[0]).toBeCloseTo(0.1);
  expect(toNight[(OUTPUT_RATE * CROSSFADE) / 2]).toBeCloseTo(0.15);
  expect(toNight.at(-1)).toBeCloseTo(0.2);
  expect((await render(day)).at(-1)).toBeCloseTo(0.1);
  const last = await render(review, true);
  expect(last[OUTPUT_RATE * 2]).toBeCloseTo(0.3);
  expect(last.at(-1)).toBeCloseTo(0, 4);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    MUSIC.day.src,
    MUSIC.night.src,
    MUSIC.review.src,
  ]);
});

it('完整保留台词起点，发言时压低音乐，句后恢复。关闭配乐时只写原单声道', async () => {
  const fetch = audio();
  const voice = new AudioBuffer({
    numberOfChannels: 1,
    length: SAMPLE_RATE,
    sampleRate: SAMPLE_RATE,
  });
  voice.getChannelData(0).fill(0.25);
  const render = (gain: number) =>
    new FilmMix(gain, new AbortController().signal).block(day, 4, voice, false);
  const dry = await render(0);
  expect(fetch).not.toHaveBeenCalled();
  expect(dry.numberOfChannels).toBe(1);
  const offset = LEAD * OUTPUT_RATE;
  expect(dry.getChannelData(0)[offset - 1]).toBe(0);
  expect(dry.getChannelData(0)[offset]).toBe(0.25);
  const mixed = await render(0.5);
  expect(mixed.length).toBe(dry.length);
  expect(mixed.numberOfChannels).toBe(2);
  expect(mixed.getChannelData(0)[OUTPUT_RATE]).toBeCloseTo(0.25 + 0.1 * DUCK);
  expect(mixed.getChannelData(1)[OUTPUT_RATE]).toBeCloseTo(0.25 - 0.1 * DUCK);
  expect(mixed.getChannelData(0).at(-1)).toBeCloseTo(0.1);
  voice.getChannelData(0).fill(0.98);
  expect((await render(1)).getChannelData(0)[OUTPUT_RATE]).toBeLessThan(1);
});

it('缺少配乐文件时明确提示，取消导出时保留取消原因', async () => {
  const fetch = audio();
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const controller = new AbortController();
  const render = () => new FilmMix(0.32, controller.signal).block(day, 3, undefined, false);
  await expect(render()).rejects.toThrow('关闭背景音乐');
  controller.abort();
  await expect(render()).rejects.toBe(controller.signal.reason);
});
