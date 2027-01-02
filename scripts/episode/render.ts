import type { RenderView, Reel } from '../../src/shared/studio';
import { DEFAULT_VOLUME } from '../../src/client/audio/music';
import {
  LEAD,
  SAMPLE_RATE,
  loadArtwork,
  segments,
  Soundtrack,
  durationOf,
  type Segment,
} from '../../src/client/studio/media';
import { createFrame, surface } from '../../src/client/studio/render';
import { wave } from '../../src/client/voice-audio';
import { exportFilm } from '../../src/client/studio/export';

/** 给剪辑师试听同一条已经混音、调速的对白，不需要按源 MP3 的长度猜切点。 */
export async function audition(publicLines: Reel) {
  const track = new Soundtrack(new AbortController().signal);
  const files: string[] = [];
  for (const s of segments(publicLines, 'game', '/game')) {
    const pcm = await track.get(s);
    if (!pcm) throw new Error('选中的原声不存在');
    const data = await wave(pcm.getChannelData(0)).arrayBuffer();
    const bytes = new Uint8Array(data);
    let output = '';
    for (let i = 0; i < bytes.length; i += 16384)
      output += String.fromCharCode(...bytes.subarray(i, i + 16384));
    files.push(btoa(output));
  }
  return files;
}

/** 对应已投影、定剪的一句对白。时间从这条干声的起点算起，单位为秒。 */
export interface MandarinTake {
  seat: number;
  text: string;
  starts: number[];
}

export function matchMandarin(s: Segment, take: MandarinTake | null, pcm?: AudioBuffer) {
  if (!s.scene.seat && !take) return;
  if (!take || !pcm || s.scene.audio || s.scene.seat !== take.seat || s.scene.text !== take.text)
    throw Error('中文配音缺失或与本镜头的发言人和台词不符');
  const { starts } = take;
  if (
    pcm.sampleRate !== SAMPLE_RATE ||
    pcm.numberOfChannels !== 1 ||
    starts.length !== Array.from(take.text).length + 1 ||
    starts.some((t, i) => !Number.isFinite(t) || t < (starts[i - 1] ?? 0) || t > pcm.duration) ||
    (starts.at(-1) ?? 0) <= (starts[0] ?? 0)
  )
    throw Error('中文干声格式或时间标记不符');
  s.mandarin = { pcm, boundaries: starts.map((t) => LEAD + t) };
}

export async function render(
  view: RenderView,
  game: Reel,
  review: Reel,
  preview: boolean,
  charactersPerSecond = 6,
  mandarin?: (MandarinTake | null)[],
  afterword: Segment[] = [],
) {
  const signal = new AbortController().signal;
  const art = await loadArtwork(game.cast);
  if (art.size !== 3 + 5 * game.cast.length) throw Error('画面素材缺失 · ' + art.size);
  const list = [
    ...segments(game, 'game', '/game'),
    ...segments(review, 'review', '/review'),
    ...afterword,
  ];
  const ending = list[game.scenes.length + review.scenes.length - 1];
  const host = review.cast.find((a) => a.seat === afterword[0]?.scene.seat);
  if (ending?.scene.cut?.kind === 'outro' && host) ending.afterwordHost = host;
  if (mandarin) {
    if (mandarin.length !== list.length) throw Error('中文配音清单与剪辑版本不一致');
    const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    for (const [i, s] of list.entries()) {
      const take = mandarin[i] ?? null;
      let pcm: AudioBuffer | undefined;
      if (take) {
        const res = await fetch('/dubbing/' + i + '.wav', { signal });
        if (!res.ok) throw Error('缺少中文母带片段 ' + i);
        pcm = await decoder.decodeAudioData(await res.arrayBuffer());
      }
      matchMandarin(s, take, pcm);
    }
  }
  const title =
    view === 'all' || list[0]?.scene.kind === 'mvp' || list[0]?.afterword
      ? list[0]
      : list.find((s) => s.scene.cut?.kind === 'title');
  if (!title) throw Error('缺少片名');
  const cover = surface();
  createFrame(title, view, art)(cover, 1.5, 3, true);
  const poster = cover.canvas.toDataURL('image/jpeg', 0.93).split(',')[1] ?? '';
  const ends: number[] = [];
  if (preview) {
    const output = surface();
    const thumb = document.createElement('canvas');
    thumb.width = 960;
    thumb.height = 540;
    const ctx = thumb.getContext('2d');
    if (!ctx) throw Error('无法绘图');
    const track = new Soundtrack(signal);
    const frames: Record<number, string> = {};
    for (const [i, s] of list.entries()) {
      const duration = durationOf(s.scene, await track.get(s), charactersPerSecond);
      ends.push((ends.at(-1) ?? 0) + duration);
      if (
        !s.scene.cut &&
        s.scene.kind !== 'verdict' &&
        s.scene.kind !== 'mvp' &&
        s.scene.kind !== 'acceptance' &&
        !s.scene.rules &&
        s.scene.title !== '天亮公布'
      )
        continue;
      const draw = createFrame(s, view, art);
      draw(output, duration * (s.scene.cut?.kind === 'lineup' ? 0.5 : 0.68), duration);
      ctx.drawImage(output.canvas, 0, 0, 960, 540);
      frames[i] = thumb.toDataURL('image/jpeg', 0.94).split(',')[1] ?? '';
    }
    return { ends, frames, poster };
  }
  // 中文干声已调过响度，使用首集听校时的配乐电平。
  const musicGain = mandarin ? 0.21 : DEFAULT_VOLUME / 100;
  const result = await exportFilm(
    list,
    view,
    art,
    signal,
    musicGain,
    (n, total, end) => {
      ends.push(end);
      if (n % 10 === 0 || n === total) console.log(view + ' · ' + n + '/' + total);
    },
    charactersPerSecond,
  );
  if (result.ext !== 'mp4') throw Error('本次试剪需要 MP4 编码器');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(result.blob);
  a.download = view + '.mp4';
  a.click();
  return { ends, poster, srt: result.subtitles, chapters: result.chapters };
}
