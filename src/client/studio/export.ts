import {
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import type { RenderView, Viewpoint } from '@shared/studio';
import { studioName } from '@shared/studio-families';
import { timedText, type TimedScene } from '@shared/studio-subtitles';
import { WIDTH, HEIGHT, viewpointTitle } from './art';
import { FilmMix, OUTPUT_RATE } from './mix';
import { durationOf, Soundtrack, type Artwork, type Segment } from './media';
import { createFrame, surface } from './render';

const videoOptions = { width: WIDTH, height: HEIGHT, bitrate: 3_600_000 };
async function formats(sound: boolean, music: boolean) {
  const audioOptions = {
    sampleRate: OUTPUT_RATE,
    numberOfChannels: music ? 2 : 1,
    bitrate: music ? 192_000 : 128_000,
  };
  if (
    (await canEncodeVideo('avc', videoOptions)) &&
    (!sound || (await canEncodeAudio('aac', audioOptions)))
  )
    return {
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      video: 'avc',
      audio: 'aac',
      ext: 'mp4',
    } as const;
  if (
    (await canEncodeVideo('vp9', videoOptions)) &&
    (!sound || (await canEncodeAudio('opus', audioOptions)))
  )
    return {
      format: new WebMOutputFormat(),
      video: 'vp9',
      audio: 'opus',
      ext: 'webm',
    } as const;
  throw new Error('当前浏览器没有可用的视频编码器，请用本机新版 Edge 或 Chrome 打开。');
}

/** 逐镜头离线编码。画面和音轨用同一个时间轴，后台标签页与慢机器不会让录制跳句。 */
export async function exportFilm(
  scenes: Segment[],
  view: RenderView,
  art: Artwork,
  signal: AbortSignal,
  musicGain: number,
  progress: (count: number, total: number, end: number) => void,
  charactersPerSecond = 6,
) {
  const mandarin = scenes.some((s) => s.mandarin);
  const voiced = mandarin || scenes.some((s) => !!s.scene.audio);
  const sound = voiced || musicGain > 0;
  const { format, video, audio, ext } = await formats(sound, musicGain > 0);
  const ctx = surface();
  const target = new BufferTarget();
  const output = new Output({ format, target });
  const videoTrack = new CanvasSource(ctx.canvas, {
    codec: video,
    bitrate: videoOptions.bitrate,
    keyFrameInterval: 4,
  });
  output.addVideoTrack(videoTrack);
  const audioTrack = sound
    ? new AudioBufferSource({ codec: audio, bitrate: musicGain ? 192_000 : 128_000 })
    : undefined;
  if (audioTrack)
    output.addAudioTrack(audioTrack, { languageCode: mandarin ? 'zho' : voiced ? 'jpn' : 'zxx' });
  const mix = new FilmMix(musicGain, signal);
  const soundtrack = new Soundtrack(signal);
  const timeline: TimedScene[] = [];
  let start = 0;
  try {
    await output.start();
    for (const [index, s] of scenes.entries()) {
      signal.throwIfAborted();
      const pcm = await soundtrack.get(s);
      const duration = durationOf(s.scene, pcm, charactersPerSecond, s.afterword);
      const draw = createFrame(s, view, art);
      const fps = s.scene.board || s.scene.cut ? 15 : s.scene.seat ? 10 : 3;
      const frames = Math.ceil(duration * fps);
      const encodeVideo = async () => {
        for (let i = 0; i < frames; i++) {
          signal.throwIfAborted();
          const t = (i * duration) / frames;
          draw(ctx, t, duration);
          await videoTrack.add(start + t, duration / frames, { keyFrame: i === 0 });
        }
      };
      const block = audioTrack
        ? await mix.block(s, duration, pcm, index === scenes.length - 1)
        : null;
      signal.throwIfAborted();
      await Promise.all([encodeVideo(), block && audioTrack?.add(block)]);
      const actor = s.cast.find((a) => a.seat === s.scene.seat);
      const { title, text, kind, day, cut } = s.scene;
      timeline.push({
        start,
        end: start + duration,
        title,
        text,
        ...(s.scene.timeoutCaption ? { timeoutCaption: true } : {}),
        kind: s.afterword ? 'afterword' : kind,
        ...(s.afterword ? { chapter: s.afterword.chapter } : {}),
        day,
        ...(cut ? { edit: cut.kind } : {}),
        ...(actor ? { actor: studioName(actor) } : {}),
        ...(s.mandarin ? { boundaries: s.mandarin.boundaries } : {}),
      });
      start += duration;
      progress(index + 1, scenes.length, start);
    }
    signal.throwIfAborted();
    await output.finalize();
    if (!target.buffer) throw new Error('影片编码没有生成文件');
    const { plain, srt } = timedText(timeline);
    return {
      ext,
      blob: new Blob([target.buffer], { type: 'video/' + ext }),
      subtitles: srt,
      chapters: plain,
    };
  } finally {
    if (output.state === 'started') await output.cancel();
  }
}

export function downloadFilm(
  output: Awaited<ReturnType<typeof exportFilm>>,
  view: Viewpoint,
  id: string,
  signal: AbortSignal,
  art?: Artwork,
) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(output.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Howl-' + viewpointTitle(view, art) + '-' + id.slice(0, 8) + '.' + output.ext;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return (
    '已生成 ' +
    output.ext.toUpperCase() +
    ' · ' +
    (output.blob.size / 1048576).toFixed(1) +
    ' MB，请查看浏览器下载。'
  );
}
