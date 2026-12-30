import { afterEach, expect, it, vi } from 'vitest';
import { presentedCast } from '@client/studio/lineup';
import { CHARACTER_IDS } from '@shared/characters';
import { ReelSchema, type StudioActor, type Scene } from '@shared/studio';
import { captionAt, durationOf, HOLD, LEAD } from '@client/studio/media';
import { correspondingScene, openProjection } from '@client/studio/projection';
import { nightChapters } from '@client/studio/ProjectionDetails';
import type { Segment } from '@client/studio/media';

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

it('夜间切换角色优先播放本夜能看的行动，跳转用药从独白开始，观众不会多出入口', () => {
  const shot = (name: string, extra: Partial<Scene> = {}): Segment => ({
    part: 'game',
    cast: [],
    path: '/demo',
    scene: {
      day: 2,
      night: true,
      marker: crypto.randomUUID(),
      kind: 'event',
      title: name,
      text: '',
      out: [],
      ...extra,
    },
  });
  const intro = [
    shot('阵容', { kind: 'opening', cut: { kind: 'lineup', seconds: 5.5 } }),
    shot('速览', {
      kind: 'opening',
      cut: {
        kind: 'brief',
        seconds: 5.5,
        deck: '3 狼　3 神　3 民',
        rows: [
          ['女巫', '全程不能自救'],
          ['猎人', '中毒不能开枪'],
          ['遗言', '首夜与放逐'],
        ],
        note: '',
        reference: [],
      },
    }),
  ];
  expect(intro.map(({ scene }) => durationOf(scene))).toEqual([5.5, 5.5]);
  expect(nightChapters(intro)).toEqual([]);
  const start = shot('入夜');
  const thought = shot('用药心声', { seat: 3, kind: 'thought' });
  const action = shot('用药', {
    board: { kind: 'potion', potion: 'none', actor: 3, knownKillTarget: 1 },
  });
  const morning = shot('天亮', { night: false });
  const own = [start, thought, action, morning];
  const audience = [start, morning];
  const cursor = {
    part: 'game' as const,
    nightDay: 2,
    markers: [crypto.randomUUID(), morning.scene.marker],
  };
  expect(correspondingScene(own, cursor)).toBe(1);
  const title = shot('本集片名', { cut: { kind: 'title', faces: [], seconds: 5 } });
  expect(correspondingScene([title, ...own], cursor)).toBe(2);
  expect(nightChapters([title, ...audience])).toEqual([]);
  expect(durationOf(title.scene)).toBe(5);
  expect(() => durationOf(title.scene, { duration: 5.5 })).toThrow('超过');
  expect(correspondingScene(own, { ...cursor, markers: [action.scene.marker] })).toBe(2);
  expect(correspondingScene(audience, cursor)).toBe(1);
  expect(nightChapters(own)).toEqual([{ day: 2, items: [['用药', 1]] }]);
  expect(nightChapters(audience)).toEqual([]);
  expect(durationOf(action.scene)).toBeGreaterThanOrEqual(4.5);
});

it('台词在配音前段快速写完，保留完整尾页再换人，字幕版也可读完', () => {
  const line: Scene = {
    marker: crypto.randomUUID(),
    kind: 'speech',
    seat: 3,
    day: 1,
    night: false,
    out: [],
    text: '发言'.repeat(30),
    title: '竞选发言',
  };
  const pcm = { duration: 12 };
  const duration = durationOf(line, pcm);
  expect(duration - LEAD - pcm.duration).toBeGreaterThanOrEqual(1.49);
  expect(duration - LEAD - pcm.duration).toBeLessThan(1.56);
  expect(captionAt([60], 1, duration).letters).toBeGreaterThan(25);
  expect(captionAt([60], 2.4, duration).letters).toBe(60);
  expect(captionAt([60], duration - 0.1, duration).letters).toBe(60);
  expect(durationOf(line)).toBeGreaterThanOrEqual(10 + HOLD);
  // 若有续页，句末停顿不能延后翻页时间。
  expect(captionAt([90, 30], 9.1, 12 + HOLD).page).toBe(1);
  expect(captionAt([90, 30], 12, 12 + HOLD)).toEqual({ page: 1, letters: 30 });
  expect(captionAt([90, 30], 13.4, 12 + HOLD)).toEqual({ page: 1, letters: 30 });
});
it('片头名单在隐藏映射时只保留排序后的型号和数量，单人仅展示本人，身份版不展示型号', () => {
  const cast: StudioActor[] = CHARACTER_IDS.map((character, i) => ({
    character,
    seat: (i + 1) as StudioActor['seat'],
    model: i === 0 ? 'Z' : 'A',
    role: i % 2 ? 'villager' : 'wolf',
  }));
  for (const view of ['suspense', 'audience'] as const) {
    const names = {
      kind: 'models',
      names: [
        ['A', 8],
        ['Z', 1],
      ],
    };
    expect(presentedCast(cast, view)).toEqual(names);
    expect(presentedCast([...cast].reverse(), view)).toEqual(names);
  }
  expect(presentedCast(cast, 'story-char-01')).toEqual({ kind: 'solo', actor: cast[0] });
  expect(presentedCast(cast, 'char-02')).toEqual({ kind: 'solo', actor: cast[1] });
  expect(JSON.stringify(presentedCast(cast, 'roles'))).not.toContain('model');
  expect(presentedCast(cast, 'strategy')).toEqual({ kind: 'table', people: cast });
});
