import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { projectFilm, type Film } from '@server/studio/film';
import { CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { Scene } from '@shared/studio';
import type { EditList } from '../../scripts/episode/editor';
import { packEdition, packReview } from '../../scripts/episode/pack';

function shot(day: number, title: string, fields: Partial<Scene> = {}): Scene {
  return {
    marker: randomUUID(),
    day,
    title,
    text: title,
    out: [],
    night: false,
    kind: 'event',
    ...fields,
  };
}

function exit(day: number, seat: SeatId) {
  return [
    shot(day, '放逐投票', {
      board: { kind: 'vote', votes: [{ seat: 7, target: seat, halfVotes: 2 }] },
    }),
    shot(day, '出局公告', { out: [seat] }),
    shot(day, '遗言', { seat, kind: 'speech', text: '我出局了。听听下一位。' }),
  ] as const;
}

function material() {
  const first = exit(1, 3),
    second = exit(2, 9);
  const scenes = [
    shot(1, '片名', { kind: 'opening', cut: { kind: 'title', faces: [3, 9], seconds: 3 } }),
    ...first,
    ...second,
    shot(3, '入夜', { night: true }),
  ];
  const inner = shot(3, '刀口', { kind: 'thought', seat: 5, night: true });
  const answer = shot(3, '回应', { kind: 'answer', seat: 2, text: '当时我改票了。是我没坚持。' });
  const verdict = shot(3, '责任票', {
    kind: 'verdict',
    board: { kind: 'vote', votes: [{ seat: 2, target: 2, halfVotes: 2 }] },
  });
  const film: Film = {
    cast: SEAT_IDS.map((seat, i) => {
      const character = CHARACTER_IDS[i];
      if (!character) throw Error('缺少测试演员');
      return { seat, character, role: [3, 5, 9].includes(seat) ? 'wolf' : 'villager' };
    }),
    shots: [
      ...scenes.map((scene) => ({ scene, audience: 'public' as const })),
      { audience: [7], scene: shot(3, '好人心声', { kind: 'thought', seat: 7, night: true }) },
      { audience: [5], scene: inner },
      {
        audience: [5],
        scene: shot(3, '投票', {
          night: true,
          board: { kind: 'nightVote', votes: [{ seat: 5, target: 7 }] },
        }),
      },
      {
        audience: [5],
        scene: shot(3, '袭击', { night: true, board: { kind: 'attack', target: 7, wolves: [5] } }),
      },
      ...[shot(3, '揭晓', { kind: 'reveal' }), answer, verdict].map((scene) => ({
        scene,
        audience: 'review' as const,
      })),
    ],
  };
  const quote = (s: Scene) => ({ marker: s.marker, text: '我出局了。' });
  const story: NonNullable<EditList['packStory']> = {
    exits: [quote(first[2]), quote(second[2])],
    lastKnife: inner.marker,
    selfVote: { marker: answer.marker, text: '是我没坚持。', echo: randomUUID() },
  };
  return { film, story, first, second, answer, verdict };
}

it('预告取两天真实放逐票，末狼在本人刀票前才有心声，不改变公开版', () => {
  const { film, story, first, second } = material();
  const day = projectFilm(film, 'audience', 'game');
  const { scenes } = packEdition(film, day, story);
  expect(scenes.slice(0, 2).map((s) => s.board)).toEqual([first[0].board, second[0].board]);
  expect(scenes[2]?.cut).toMatchObject({ kind: 'title', faces: [5] });
  expect(scenes.filter((s) => s.kind === 'thought').map((s) => s.marker)).toEqual([
    story.lastKnife,
  ]);
  expect(scenes.at(-2)?.board?.kind).toBe('nightVote');
  expect(
    packEdition(film, day).scenes.some((s) => s.kind === 'thought' || s.cut?.kind === 'wolfExit'),
  ).toBe(false);
  expect(() => packEdition(film, day, { ...story, lastKnife: first[2].marker })).toThrow(
    '最后一刀',
  );
  second[0].board = {
    kind: 'vote',
    votes: [
      { seat: 7, target: 9, halfVotes: 2 },
      { seat: 9, target: 7, halfVotes: 2 },
    ],
  };
  expect(() => packEdition(film, projectFilm(film, 'audience', 'game'), story)).toThrow('放逐票型');
});

it('只有自投者才能在责任票后引用自己回答里的完整末句，且不重复播报', () => {
  const { film, story, answer, verdict } = material();
  const review = projectFilm(film, 'audience', 'review');
  const { scenes } = packReview(review, story);
  expect(scenes.map((s) => s.kind)).toEqual(['reveal', 'answer', 'verdict', 'thought']);
  expect([scenes[1]?.text, scenes[3]?.text].join('')).toBe(answer.text);
  expect(scenes[3]).toMatchObject({
    seat: 2,
    text: story.selfVote.text,
    title: expect.stringContaining('复盘原话'),
  });
  expect(() =>
    packReview(review, { ...story, selfVote: { ...story.selfVote, text: '没坚持。' } }),
  ).toThrow('自投心声');
  verdict.board = {
    kind: 'vote',
    votes: [
      { seat: 2, target: 7, halfVotes: 2 },
      { seat: 7, target: 7, halfVotes: 2 },
    ],
  };
  expect(() => packReview(projectFilm(film, 'audience', 'review'), story)).toThrow('自投心声');
});
