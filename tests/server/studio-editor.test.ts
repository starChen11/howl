import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS } from '@shared/domain';
import { isIntro, isPreview, type Reel, type Scene } from '@shared/studio';
import { direct } from '@server/studio/director';
import { projectEdition } from '@server/studio/edition';
import type { Film } from '@server/studio/film';
import { episodePaths } from '../../scripts/episode/paths';
import { logicSheet } from '../../scripts/episode/logic-review';
import {
  applyEdits,
  editedFilm,
  editorSheet,
  EditListSchema,
  trimDaylight,
} from '../../scripts/episode/editor';

function source() {
  const cast = SEAT_IDS.map((seat, i) => ({
    seat,
    character: CHARACTER_IDS[i] ?? assert.fail(),
    model: 'M' + seat,
  }));
  const question: Scene = {
    kind: 'speech',
    title: '轮流发言',
    seat: 1,
    text: '2号，你刚才不是说不信我吗？怎么改票了呀？',
    audio: randomUUID(),
    marker: randomUUID(),
    out: [4],
    sheriff: 3,
    day: 1,
    night: false,
  };
  const response: Scene = {
    ...question,
    seat: 2,
    day: 2,
    marker: randomUUID(),
    audio: randomUUID(),
    title: '警长归票',
    text: '因为你说得对。今天投3号。',
  };
  const game: Reel = { cast, scenes: [question, response] };
  const base = direct(game);
  const part = { marker: response.marker, text: '今天投3号。', from: 2, to: 3.8, seconds: 2.2 };
  const edits = EditListSchema.parse({ version: 1, opening: [part] });
  const cut = () =>
    projectEdition({ cast, shots: [] }, 'suspense', game, undefined, applyEdits(base, edits, game));
  return { game, question, response, base, edits, part, cut };
}

describe('按本局素材剪片', () => {
  it('超时括注只标主创指定的公开原话，文字和配音不变', () => {
    const { game, question, response } = source();
    const edit = EditListSchema.parse({ version: 1, timeoutCaption: question.marker });
    const result = trimDaylight(game, game, edit);
    expect(result.scenes).toEqual([{ ...question, timeoutCaption: true }, response]);
    expect(question.timeoutCaption).toBeUndefined();
    const altered = { ...game, scenes: [{ ...question, text: '另写台词' }] };
    expect(() => trimDaylight(altered, game, edit)).toThrow('公开发言');
    question.night = true;
    expect(() => trimDaylight(game, game, edit)).toThrow('公开发言');
  });

  it('票型前情只引用此前公布的整张票，按轮次和目标显示，不能把口述当票型', () => {
    const { game, question, response, base } = source();
    const ballot: Scene = {
      marker: randomUUID(),
      kind: 'event',
      day: 1,
      night: false,
      out: [],
      title: '警长竞选 · 警下投票',
      text: '警长票型：7→6、8→1',
      board: {
        kind: 'vote',
        votes: [
          { seat: 7, target: 6, halfVotes: 2 },
          { seat: 8, target: 1, halfVotes: 2 },
        ],
      },
    };
    const banish: Scene = {
      ...ballot,
      marker: randomUUID(),
      title: '放逐投票',
      text: '7→2',
      board: { kind: 'vote', votes: [{ seat: 7, target: 2, halfVotes: 2 }] },
    };
    game.scenes = [question, ballot, banish, response];
    const note = (at: Scene, text: string) =>
      EditListSchema.parse({
        version: 1,
        notes: [
          {
            at: at.marker,
            label: '两次投票',
            quotes: [
              { marker: ballot.marker, text },
              { marker: banish.marker, text: '7→2' },
            ],
          },
        ],
      });
    expect(() => applyEdits(base, note(question, '7→6'), game)).toThrow('此前');
    expect(() => applyEdits(base, note(response, '7→'), game)).toThrow('单票');
    expect(() => applyEdits(base, note(response, '7→2'), game)).toThrow('单票');
    const edit = note(response, '7→6');
    const cut = projectEdition(
      { cast: game.cast, shots: [] },
      'suspense',
      game,
      undefined,
      applyEdits(base, edit, game),
    );
    const r = cut.scenes.find((s) => s.marker === response.marker);
    if (r?.cut?.kind !== 'detail') throw Error('投票对照缺失');
    expect(r.cut.notes).toEqual([
      { seat: 6, text: '第1天 · 警长票　7→6' },
      { seat: 2, text: '第1天 · 放逐票　7→2' },
    ]);
    const review: Reel = {
      cast: game.cast,
      scenes: [{ ...ballot, kind: 'reveal', marker: randomUUID() }],
    };
    expect(logicSheet(game, cut, review, edit).live.references.map((r) => r.text)).toEqual([
      '7→6',
      '7→2',
    ]);
    const first = r.cut.notes[0];
    assert(first);
    first.seat = 2;
    expect(() => logicSheet(game, cut, review, edit)).toThrow('提示卡引用');
  });

  it('人工题签只改节目卡，引文只能回看，节选保持原序且不会改票、改整局或改有声发言', () => {
    const { game, question, response, base } = source();
    const input = {
      version: 1,
      feature: {
        title: '你信谁？',
        hook: '这次改票有道理吗？',
        outro: '下局还能说服对方吗？',
        leads: [response.marker, question.marker],
        pause: {
          before: response.marker,
          title: '你会改票吗？',
          question: '还记得前一天的选择吗？',
        },
        replay: question.marker,
      },
      notes: [
        {
          at: response.marker,
          label: '上一轮',
          quotes: [{ marker: question.marker, text: '怎么改票了呀？' }],
        },
      ],
      subtitles: {
        charactersPerSecond: 8,
        trims: [{ marker: question.marker, keep: ['2号，', '怎么改票了呀？'] }],
      },
    };
    const edit = EditListSchema.parse(input);
    const plan = applyEdits(base, edit, game);
    expect(plan.faces).toEqual([2, 1]);
    expect(plan.choice?.before).toBe(response);
    expect(plan.thoughts).toEqual([question]);
    const noReplay = EditListSchema.parse({
      ...input,
      feature: { ...input.feature, replay: undefined },
    });
    expect(applyEdits(base, noReplay, game).thoughts).toEqual(base.thoughts);
    expect(plan.details?.get(response.marker)?.quotes[0]?.source).toBe(question);
    expect(() => trimDaylight(game, game, edit)).toThrow('节选');
    delete question.audio;
    const shorter = trimDaylight(game, game, edit);
    expect(shorter.scenes[0]?.text).toBe('2号，……怎么改票了呀？');
    expect(shorter.scenes[1]).toEqual(response);
    expect(question.text).toContain('不是说不信我吗');
    for (const keep of [['怎么改票了呀？', '2号，'], ['换一句。']]) {
      const invalid = EditListSchema.parse({
        ...input,
        subtitles: { charactersPerSecond: 8, trims: [{ marker: question.marker, keep }] },
      });
      expect(() => trimDaylight(game, game, invalid)).toThrow('原序');
    }
    const later = EditListSchema.parse({
      ...input,
      notes: [
        {
          at: question.marker,
          label: '未来',
          quotes: [{ marker: response.marker, text: '今天投3号。' }],
        },
      ],
    });
    expect(() => applyEdits(base, later, game)).toThrow('此前');
    question.kind = 'event';
    expect(() => trimDaylight(game, game, edit)).toThrow();
  });
  it('字幕试剪从白天公开发言按顺序截原句，不虚构录音切点，不可抹去原声', () => {
    const { game, question, response, base } = source();
    const opening = [
      { marker: question.marker, text: '怎么改票了呀？', subtitle: true },
      { marker: response.marker, text: '因为你说得对。', subtitle: true },
    ];
    const edits = EditListSchema.parse({ version: 1, opening });
    const plan = () => applyEdits(base, edits, game);
    expect(plan).toThrow('原声');
    delete question.audio;
    delete response.audio;
    const result = projectEdition(
      { cast: game.cast, shots: [] },
      'suspense',
      game,
      undefined,
      plan(),
    );
    const clips = result.scenes.filter(isPreview);
    expect(clips.map((s) => s.text)).toEqual(opening.map((s) => s.text));
    expect(
      clips.every((s) => !s.sheriff && !s.out.length && !s.audio && s.cut?.kind === 'teaser'),
    ).toBe(true);
    expect(result.scenes.find((s) => s.marker === response.marker)?.text).toBe(response.text);
    edits.opening?.reverse();
    expect(plan).toThrow('顺序');
    if (edits.opening?.[0]) edits.opening[0].text = '改了原意。';
    expect(plan).toThrow('原话');
  });

  it('自动预告和 Agent 选段都复用正片发言和原声，预告不提前标出警徽与出局名单', () => {
    const { game, question, response, base, cut } = source();
    const auto = projectEdition({ cast: game.cast, shots: [] }, 'suspense', game, undefined, base)
      .scenes[0];
    assert(auto);
    expect(isPreview(auto) && isIntro(auto)).toBe(true);
    expect(auto).toMatchObject({
      kind: 'speech',
      title: question.title,
      audio: question.audio,
      text: question.text,
      seat: 1,
      out: [],
    });
    expect(auto.sheriff).toBeUndefined();
    const film = cut();
    const preview = film.scenes[0];
    assert(preview);
    expect(preview).toMatchObject({
      kind: 'speech',
      title: response.title,
      seat: 2,
      out: [],
      audio: response.audio,
      text: '今天投3号。',
      cut: { kind: 'excerpt', from: 2, to: 3.8 },
    });
    expect(preview.sheriff).toBeUndefined();
    expect(preview.marker).not.toBe(response.marker);
    expect(film.scenes.filter(isPreview)).toHaveLength(1);
    expect(film.scenes.find((s) => s.marker === response.marker)).toMatchObject(response);
    expect(film.scenes.find((s) => !isIntro(s))?.marker).toBe(question.marker);
  });
  it('单人版标题和收尾跟随实际选段的双方，不能沿用初剪时无关的搭档', () => {
    const { game, base, question, part } = source();
    const early = { ...base, faces: [1, 3] as (1 | 3)[] };
    const edit = EditListSchema.parse({
      version: 1,
      story: {
        character: 'char-01',
        opening: [{ ...part, marker: question.marker, text: '怎么改票了呀？' }, part],
      },
    });
    for (const review of [undefined, game])
      expect(applyEdits(early, edit, game, review, 'char-01').faces).toEqual([1, 2]);
    expect(early.faces).toEqual([1, 3]);
    edit.story?.opening.shift();
    expect(() => applyEdits(early, edit, game, undefined, 'char-01')).toThrow('主角');
  });
  it('公开表不输出型号映射、底牌、私聊、独白或遗言，并拒绝其他局的剪辑单和自行改写', () => {
    const { game, question, edits, part, cut } = source();
    game.scenes.push(
      { ...question, night: true, marker: randomUUID(), text: '夜聊' },
      { ...question, kind: 'thought', marker: randomUUID(), text: '心声' },
      { ...question, title: '遗言', marker: randomUUID(), text: '遗言' },
    );
    const rows = editorSheet(game);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/夜聊|心声|遗言|model|"role"|audio/);
    expect(() =>
      editorSheet({ ...game, cast: game.cast.map((a) => ({ ...a, role: 'seer' })) }),
    ).toThrow('公开视角');
    for (const change of [
      { marker: randomUUID() },
      { marker: game.scenes[2]?.marker ?? assert.fail() },
      { text: '我才是真的！' },
      { from: 4 },
      { seconds: 1 },
    ]) {
      edits.opening = [{ ...part, ...change }];
      expect(cut).toThrow();
    }
    edits.opening = [part, part];
    expect(cut).toThrow('不重叠');
    expect(EditListSchema.safeParse({ ...edits, winners: [2] }).success).toBe(false);
  });
  it('新的制作项目和历史试映分开，集号和项目名不能跳出素材目录', () => {
    const paths = episodePaths('01', 'show');
    expect(paths.filmPath).toBe('reports/productions/show/episode-01-check/film.json');
    expect(paths.pilot).toBeUndefined();
    expect(episodePaths('01').pilot).toBeDefined();
    expect(() => episodePaths('01', '../show')).toThrow();
    expect(() => episodePaths('../02', 'show')).toThrow();
  });
  it('补录只替换指定公开或赛后原句的副本，不能错配、重复或挪用私密录音', async () => {
    const { game, question, response } = source();
    const clip = randomUUID();
    const folder = await mkdtemp(join(tmpdir(), 'howl-editor-'));
    const review = { ...response, kind: 'acceptance' as const };
    const film: Film = {
      cast: game.cast,
      shots: [
        { scene: question, audience: 'public' },
        { scene: review, audience: 'review' },
        { scene: { ...question, audio: randomUUID(), marker: randomUUID() }, audience: [1] },
      ],
    };
    const decision = (audio: string) => EditListSchema.parse({ version: 1, pickups: [audio] });
    const put = async (marker: string, audio: string = clip) => {
      await writeFile(join(folder, audio + '.json'), JSON.stringify({ clip: audio, marker }));
      return editedFilm(film, decision(audio), folder + '/');
    };
    try {
      const original = structuredClone(film);
      expect((await put(question.marker)).shots[0]?.scene.audio).toBe(clip);
      expect((await put(review.marker)).shots[1]?.scene.audio).toBe(clip);
      expect(film).toEqual(original);
      const privateScene = film.shots[2]?.scene ?? assert.fail();
      await expect(
        editedFilm(film, { version: 1, pickups: [clip, clip] }, folder + '/'),
      ).rejects.toThrow('唯一');
      await expect(put(randomUUID())).rejects.toThrow('唯一');
      await expect(put(privateScene.marker)).rejects.toThrow('唯一');
      await expect(put(question.marker, privateScene.audio ?? assert.fail())).rejects.toThrow(
        '挪用',
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
  it('只剪完整的四组复盘，人物版未选中主角时保留原有主角问题', () => {
    const { game, base, question } = source();
    const review: Reel = {
      cast: game.cast,
      scenes: SEAT_IDS.flatMap((seat, i) => {
        const target = SEAT_IDS[(i + 1) % 9] ?? assert.fail();
        return [
          { ...question, marker: randomUUID(), kind: 'question' as const, seat, target },
          {
            ...question,
            marker: randomUUID(),
            kind: 'answer' as const,
            seat: target,
            target: seat,
          },
        ];
      }),
    };
    const markers = editorSheet(game, review)
      .slice(3, 7)
      .map((s) => s.marker);
    const decisions = EditListSchema.parse({ version: 1, interviews: markers });
    expect(applyEdits(base, decisions, game, review).interview).toEqual([4, 5, 6, 7]);
    expect(applyEdits(base, decisions, game, review, 'char-01').interview).toEqual(base.interview);
    markers[0] = randomUUID();
    expect(() => applyEdits(base, { ...decisions, interviews: markers }, game, review)).toThrow(
      '完整问答',
    );
  });
});
