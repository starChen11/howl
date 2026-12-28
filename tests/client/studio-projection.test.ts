import { afterEach, expect, it, vi } from 'vitest';
import { CHARACTER_IDS } from '@shared/characters';
import { ReelSchema } from '@shared/studio';
import { openProjection } from '@client/studio/projection';

vi.mock('@client/studio/media', async (actual) => ({
  ...(await actual<typeof import('@client/studio/media')>()),
  loadArtwork: async () => new Map(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it('换视角按共同镜头衔接，不把私密内容带进来，也不为寻找下一幕预读底牌', async () => {
  const markers = Array.from({ length: 4 }, () => crypto.randomUUID());
  const reel = ReelSchema.parse({
    cast: CHARACTER_IDS.map((character, i) => ({ character, seat: i + 1 })),
    scenes: [0, 2].map((n) => ({
      kind: 'event',
      marker: markers[n],
      title: '公告',
      text: '公开内容',
      day: 1,
      night: false,
      out: [],
    })),
  });
  const fetch = vi.fn(async () => Response.json(reel));
  vi.stubGlobal('fetch', fetch);
  const open = (from: number) =>
    openProjection(
      'demo',
      'audience',
      { part: 'game', markers: markers.slice(from) },
      new AbortController().signal,
    );
  const same = await open(0);
  expect(same.index).toBe(0);
  const hidden = await open(1);
  expect(hidden.index).toBe(1);
  expect(hidden.list[hidden.index]?.scene.marker).toBe(markers[2]);
  expect((await open(3)).index).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledWith('/api/studio/demo/audience/game', expect.anything());
  await Promise.all([hidden.screen.review(), hidden.screen.review()]);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch).toHaveBeenLastCalledWith('/api/studio/demo/audience/review', expect.anything());
});
