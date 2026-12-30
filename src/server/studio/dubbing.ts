import { randomUUID } from 'node:crypto';
import type { DubRequest, StudioProgress } from '@shared/studio';
import { projectFilm, type Film, type Recording } from './film';
import type { Material } from './production';

type Offer = NonNullable<StudioProgress['offer']>;
type Pending = {
  offer: Offer;
  material: Material;
  scopes: Record<DubRequest['scope'], Recording[]>;
  timer: ReturnType<typeof setTimeout>;
};

export function countMaterial(progress: StudioProgress, film: Film) {
  if (!progress.voiced) return;
  const speech = film.shots.filter((s) => s.scene.seat);
  progress.total = speech.length;
  progress.recordings = speech.filter((s) => s.scene.audio).length;
  progress.missing = progress.total - progress.recordings;
}

/** 条数按原素材计，回放去重。不能补配错稿，也不能由前端指定音色、文本或音频 ID。 */
export function missingRecordings({ film, recordings }: Material) {
  const library = recordings.filter((r) => !r.scene.audio && r.scene.seat && r.take?.ja);
  const selected = (view: 'suspense' | 'strategy') => {
    const markers = new Set(
      (['game', 'review'] as const).flatMap((part) =>
        projectFilm(film, view, part).scenes.map((s) => s.marker),
      ),
    );
    return library.filter((r) => markers.has(r.scene.marker));
  };
  return { library, suspense: selected('suspense'), strategy: selected('strategy') };
}

// 日语稿不写进片库。到时、关服或补齐后释放，已经录好的音频与影片长期分开保存。
export const OFFER_MS = 30 * 60 * 1000;
export class DubbingShelf {
  private readonly drafts = new Map<string, Pending>();
  private drop(key: string) {
    const pending = this.drafts.get(key);
    if (pending) {
      clearTimeout(pending.timer);
      this.drafts.delete(key);
    }
    return pending;
  }
  close() {
    for (const key of this.drafts.keys()) this.drop(key);
  }
  keep(key: string, material: Material) {
    this.drop(key);
    const scopes = missingRecordings(material);
    if (!scopes.library.length) return;
    const offer: Offer = {
      token: randomUUID(),
      expires: Date.now() + OFFER_MS,
      suspense: scopes.suspense.length,
      strategy: scopes.strategy.length,
      library: scopes.library.length,
    };
    const timer = setTimeout(() => this.drop(key), OFFER_MS);
    timer.unref();
    // 成功录制的稿件在这里即可释放。
    this.drafts.set(key, {
      offer,
      timer,
      scopes,
      material: { ...material, recordings: scopes.library },
    });
  }
  offer(key: string) {
    const p = this.drafts.get(key);
    if (!p) return;
    if (Date.now() >= p.offer.expires) {
      this.drop(key);
      return;
    }
    return p.offer;
  }
  take(key: string, { scope, token }: DubRequest) {
    const offer = this.offer(key);
    if (!offer || token !== offer.token || !offer[scope]) return;
    const draft = this.drop(key);
    if (draft) return { material: draft.material, selected: draft.scopes[scope] };
  }
}
