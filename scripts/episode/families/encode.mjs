import { Output, BufferTarget, CanvasSource, AudioBufferSource, Mp4OutputFormat } from 'mediabunny';
import { FilmMix } from '../../../src/client/studio/mix';
import { LEAD, SAMPLE_RATE } from '../../../src/client/studio/media';
import { timedText } from '../../../src/shared/studio-subtitles';
import { stage } from './stage.mjs';
export { audition } from '../../voice-audition/families/encode.mjs';

function surface(w = 1920, h = 1080) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d', { alpha: false });
}
const jpeg = (c) => c.canvas.toDataURL('image/jpeg', 0.94).split(',')[1];

export async function proof({ cast, shots }, which) {
  const ctx = surface(),
    frame = await stage(cast);
  const stills = {};
  const sheet = surface(4 * 448, Math.ceil(which.length / 4) * 252);
  sheet.imageSmoothingQuality = 'high';
  for (const [i, s] of shots.entries()) {
    const duration = s.seconds ?? 5;
    frame(s)(ctx, duration * 0.72, duration, true);
    const j = which.indexOf(i);
    if (j === -1) continue;
    stills[i] = jpeg(ctx);
    sheet.drawImage(ctx.canvas, (j % 4) * 448, Math.floor(j / 4) * 252, 448, 252);
  }
  return { sheet: jpeg(sheet), stills };
}

async function sound(decoder, s) {
  if (!s.clip) return;
  const response = await fetch(s.clip);
  if (!response.ok) throw Error('缺少录音 ' + s.clip);
  const src = await decoder.decodeAudioData(await response.arrayBuffer());
  if (s.from === undefined) return src;
  const from = Math.round(s.from * SAMPLE_RATE),
    to = s.to === undefined ? src.length : Math.round(s.to * SAMPLE_RATE);
  if (to > src.length || from >= to) throw Error('原声切点越界 ' + s.text);
  const out = decoder.createBuffer(1, to - from, SAMPLE_RATE);
  out.copyToChannel(src.getChannelData(0).subarray(from, to), 0);
  return out;
}

function seconds(s, voice) {
  if (!voice) return s.seconds ?? (s.board?.kind === 'elected' ? 2.5 : 2.95);
  const hold = s.teaser
    ? 0.26
    : s.replay
      ? 0.48
      : s.kind === 'acceptance'
        ? 1.85
        : s.title === '遗言'
          ? 1.12
          : s.kind === 'question'
            ? 0.48
            : 0.78;
  return Math.ceil(20 * Math.max(LEAD + voice.duration + hold, s.text.length / 8.4)) / 20;
}

export async function encode({ cast, shots }) {
  const frame = await stage(cast),
    ctx = surface();
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const beds = new FilmMix(0.21, new AbortController().signal);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new CanvasSource(ctx.canvas, { codec: 'avc', bitrate: 4700000 });
  const audio = new AudioBufferSource({ codec: 'aac', bitrate: 192000 });
  output.addVideoTrack(video);
  output.addAudioTrack(audio, { languageCode: 'zho' });
  const rows = [];
  // 选角片段直接从对话开始，取首个镜头作封面。
  const cover = shots.find((s) => s.kind === 'poster') ?? shots[0];
  let poster;
  try {
    await output.start();
    for (const [ix, scene] of shots.entries()) {
      const pcm = await sound(decoder, scene);
      const start = rows.at(-1)?.end ?? 0;
      const duration = seconds(scene, pcm),
        end = Math.round(1000 * (start + duration)) / 1000;
      const block = await beds.block(
        { part: scene.part, scene },
        duration,
        pcm,
        ix === shots.length - 1,
      );
      const draw = frame(scene);
      if (scene === cover) {
        draw(ctx, 1, duration, true);
        poster = jpeg(ctx);
      }
      const frames = async () => {
        const n = Math.ceil(duration * 12);
        for (let f = 0; f < n; f++) {
          const t = (f * duration) / n;
          draw(ctx, t, duration);
          await video.add(start + t, duration / n, { keyFrame: f === 0 });
        }
      };
      await Promise.all([frames(), audio.add(block)]);
      const { seat, kind, day, night, title, text, chapter, clip, from, to, teaser, replay } =
        scene;
      rows.push({
        start,
        end,
        seat,
        actor: cast[seat - 1]?.name,
        kind,
        day,
        night,
        title,
        text,
        chapter,
        clip,
        from,
        to,
        teaser,
        replay,
        voice: pcm?.duration,
      });
    }
    await output.finalize();
    if (!target.buffer || !poster) throw Error('未生成影片或封面');
    const anchor = document.createElement('a');
    anchor.download = 'half-vote.mp4';
    anchor.href = URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }));
    anchor.click();
    const { srt } = timedText(
      rows
        .filter((s) => s.actor)
        .map((s) => ({
          ...s,
          start: s.start + LEAD,
          end: s.start + LEAD + s.voice,
          edit: 'excerpt',
        })),
    );
    return { poster, rows, srt };
  } finally {
    if (output.state === 'started') await output.cancel();
  }
}
