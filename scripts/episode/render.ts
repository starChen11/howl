import type { Viewpoint, Reel } from '../../src/shared/studio';
import { DEFAULT_VOLUME } from '../../src/client/audio/music';
import { loadArtwork, segments, Soundtrack, durationOf } from '../../src/client/studio/media';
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

export async function render(
  view: Viewpoint,
  game: Reel,
  review: Reel,
  preview: boolean,
  charactersPerSecond = 6,
) {
  const signal = new AbortController().signal;
  const art = await loadArtwork(game.cast);
  if (art.size !== 3 + 5 * game.cast.filter((a) => a.family !== 'hidden').length)
    throw Error('画面素材缺失 · ' + art.size);
  const list = [...segments(game, 'game', '/game'), ...segments(review, 'review', '/review')];
  const title =
    view === 'all' || view === 'roles' || list[0]?.scene.kind === 'mvp'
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
  const result = await exportFilm(
    list,
    view,
    art,
    signal,
    DEFAULT_VOLUME / 100,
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
  return { ends, poster };
}
