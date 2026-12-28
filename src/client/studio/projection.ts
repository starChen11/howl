import type { Viewpoint } from '@shared/studio';
import { loadReel, reelPath } from './api';
import { loadArtwork, segments, Soundtrack, type Segment, type Artwork } from './media';

export interface Projection {
  art: Artwork;
  soundtrack: Soundtrack;
  game: Segment[];
  review: () => Promise<Segment[]>;
  signal: AbortSignal;
}

export interface Playhead {
  part: Segment['part'];
  markers: string[];
}

export function correspondingScene(list: Segment[], cursor: Playhead | null) {
  if (!cursor || cursor.part !== list[0]?.part) return 0;
  const sceneByMarker = new Map(list.map(({ scene }, index) => [scene.marker, index]));
  for (const marker of cursor.markers) {
    const next = sceneByMarker.get(marker);
    if (next !== undefined) return next;
  }
  // 最后一个夜晚的私密镜头可能在此视角完全不存在。停在最后一个公开镜头，不能提前揭晓。
  return list.length - 1;
}

/** 只保留定位用的随机标记。新视角从自己的投影里重新取台词、角色及录音。 */
export async function openProjection(
  id: string,
  view: Viewpoint,
  cursor: Playhead | null,
  signal: AbortSignal,
) {
  const load = async (part: Segment['part']) => {
    const path = reelPath(id, view, part);
    return segments(await loadReel(path, signal), part, path);
  };
  let pending: Promise<Segment[]> | undefined;
  const review = () =>
    (pending ??= load('review').catch((e) => {
      pending = undefined;
      throw e;
    }));
  const [art, game, ending] = await Promise.all([
    loadArtwork(),
    load('game'),
    cursor?.part === 'review' ? review() : undefined,
  ]);
  const list = ending ?? game;
  const screen: Projection = { art, game, review, signal, soundtrack: new Soundtrack(signal) };
  return { screen, list, index: correspondingScene(list, cursor) };
}
