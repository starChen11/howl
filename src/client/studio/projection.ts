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
  nightDay?: number;
}

export function correspondingScene(list: Segment[], cursor: Playhead | null) {
  if (!cursor || cursor.part !== list[0]?.part) return 0;
  const sceneByMarker = new Map(list.map(({ scene }, index) => [scene.marker, index]));
  const current = cursor.markers[0];
  // 本人看不见上一视角的行动时，先找本夜自己能看的行动，避免直接跳到天亮。
  if (cursor.nightDay !== undefined && current && !sceneByMarker.has(current)) {
    const night = list.findIndex(
      ({ scene: s }) =>
        s.day === cursor.nightDay &&
        s.night &&
        !s.cut &&
        s.kind !== 'opening' &&
        s.title !== '入夜',
    );
    if (night >= 0) return night;
  }
  for (const marker of cursor.markers) {
    const next = sceneByMarker.get(marker);
    if (next !== undefined) return next;
  }
  // 最后一个夜晚的私密镜头可能在此视角完全不存在。停在最后一个公开镜头，不能提前揭晓。
  return list.length - 1;
}

/** 只保留定位用的随机标记和公开夜次。新视角从自己的投影里重新取台词、角色及录音。 */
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
  const [game, ending] = await Promise.all([
    load('game'),
    cursor?.part === 'review' ? review() : undefined,
  ]);
  const art = await loadArtwork(game[0]?.cast);
  const list = ending ?? game;
  const screen: Projection = { art, game, review, signal, soundtrack: new Soundtrack(signal) };
  return { screen, list, index: correspondingScene(list, cursor) };
}
