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
import type { Viewpoint } from '@shared/studio';
import { WIDTH, HEIGHT, viewpointTitle } from './art';
import { durationOf, LEAD, SAMPLE_RATE, Soundtrack, type Artwork, type Segment } from './media';
import { createFrame, surface } from './render';

const videoOptions = { width: WIDTH, height: HEIGHT, bitrate: 3_600_000 };
const audioOptions = { sampleRate: 2 * SAMPLE_RATE, numberOfChannels: 1, bitrate: 128_000 };

async function formats(voiced: boolean) {
  if (
    (await canEncodeVideo('avc', videoOptions)) &&
    (!voiced || (await canEncodeAudio('aac', audioOptions)))
  )
    return {
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      video: 'avc',
      audio: 'aac',
      ext: 'mp4',
    } as const;
  if (
    (await canEncodeVideo('vp9', videoOptions)) &&
    (!voiced || (await canEncodeAudio('opus', audioOptions)))
  )
    return {
      format: new WebMOutputFormat(),
      video: 'vp9',
      audio: 'opus',
      ext: 'webm',
    } as const;
  throw new Error('当前浏览器没有可用的视频编码器，请用本机新版 Edge 或 Chrome 打开。');
}

function audioBlock(duration: number, buffer?: AudioBuffer) {
  const { sampleRate, numberOfChannels } = audioOptions;
  const out = new AudioBuffer({
    numberOfChannels,
    sampleRate,
    length: Math.round(duration * sampleRate),
  });
  if (!buffer) return out;
  const samples = buffer.getChannelData(0);
  const dst = out.getChannelData(0);
  const offset = Math.round(LEAD * sampleRate);
  for (let i = 0; i < samples.length; i++) {
    const current = samples[i] ?? 0;
    dst[offset + i * 2] = current;
    dst[offset + i * 2 + 1] = (current + (samples[i + 1] ?? current)) / 2;
  }
  return out;
}

/** 逐镜头离线编码。画面和音轨用同一个时间轴，后台标签页与慢机器不会让录制跳句。 */
export async function exportFilm(
  scenes: Segment[],
  view: Viewpoint,
  art: Artwork,
  signal: AbortSignal,
  progress: (count: number, total: number) => void,
) {
  const voiced = scenes.some((s) => !!s.scene.audio);
  const { format, video, audio, ext } = await formats(voiced);
  const ctx = surface();
  const target = new BufferTarget();
  const output = new Output({ format, target });
  const videoTrack = new CanvasSource(ctx.canvas, {
    codec: video,
    bitrate: videoOptions.bitrate,
    keyFrameInterval: 4,
  });
  output.addVideoTrack(videoTrack);
  const audioTrack = voiced
    ? new AudioBufferSource({ codec: audio, bitrate: audioOptions.bitrate })
    : undefined;
  if (audioTrack) output.addAudioTrack(audioTrack, { languageCode: 'jpn' });
  const soundtrack = new Soundtrack(signal);
  let start = 0;
  try {
    await output.start();
    for (const [index, s] of scenes.entries()) {
      signal.throwIfAborted();
      const pcm = await soundtrack.get(s);
      const duration = durationOf(s.scene, pcm);
      const draw = createFrame(s, view, art);
      const fps = s.scene.board ? 15 : s.scene.seat ? 10 : 3;
      const frames = Math.ceil(duration * fps);
      const encodeVideo = async () => {
        for (let i = 0; i < frames; i++) {
          signal.throwIfAborted();
          const t = (i * duration) / frames;
          draw(ctx, t, duration);
          await videoTrack.add(start + t, duration / frames, { keyFrame: i === 0 });
        }
      };
      await Promise.all([encodeVideo(), audioTrack?.add(audioBlock(duration, pcm))]);
      start += duration;
      progress(index + 1, scenes.length);
    }
    signal.throwIfAborted();
    await output.finalize();
    if (!target.buffer) throw new Error('影片编码没有生成文件');
    return { ext, blob: new Blob([target.buffer], { type: 'video/' + ext }) };
  } finally {
    if (output.state === 'started') await output.cancel();
  }
}

export function downloadFilm(
  output: Awaited<ReturnType<typeof exportFilm>>,
  view: Viewpoint,
  id: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(output.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Howl-' + viewpointTitle(view) + '-' + id.slice(0, 8) + '.' + output.ext;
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
