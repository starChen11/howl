import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import * as tts from '@server/voice/tts';
import { DubbingShelf, OFFER_MS } from '@server/studio/dubbing';
import { replay } from '@engine/replay';
import { CHARACTERS, CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS } from '@shared/domain';
import { countVotes } from '@shared/votes';
import {
  ReelSchema,
  StudioRequestSchema,
  storyOf,
  ViewpointSchema,
  type Scene,
  type StudioRequest,
} from '@shared/studio';
import { buildApp } from '@server/app';
import { players } from '@server/studio/players';
import { scriptedAgent } from '@server/ai/agent';
import { recordMatch } from '@server/studio/match';
import { direct } from '@server/studio/director';
import { CHAT_CLOSE, CHAT_REPLY, CHAT_OPEN } from '@server/llm/prompts/studio';
import { snapshotOf, assembleFilm, projectFilm } from '@server/studio/film';
import { recordReview } from '@server/studio/review';
import { initialProgress, dub } from '@server/studio/production';
import { StudioStore } from '@server/store/studio-store';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { studioRoutes } from '@server/routes/studio';

function demo(): StudioRequest {
  return { id: randomUUID(), mode: 'slaughter-side', source: { kind: 'demo' } };
}

async function record(seed = 17, mode: StudioRequest['mode'] = 'slaughter-side') {
  const request = { ...demo(), mode };
  const signal = new AbortController().signal;
  const cast = players(request, seed, {
    signal,
    beforeRequest() {
      throw Error('离线不能请求模型');
    },
  });
  const match = await cast.play(() => {});
  await cast.close();
  const snapshot = snapshotOf(match);
  const review = await recordReview({ snapshot, signal, progress() {} });
  const assembled = assembleFilm(match, snapshot, review, (s) => 'Model-' + s);
  return { request, signal, match, review, ...assembled };
}

describe('自动局和影片视角', () => {
  it('九个单人剪辑都公开全桌模型，私密行动和底牌只跟随主角', async () => {
    const { film } = await record();
    for (const { scene } of film.shots) if (scene.seat) scene.audio = randomUUID();
    for (const { seat, character } of film.cast) {
      const story = ViewpointSchema.parse(storyOf(character));
      const full = projectFilm(film, character, 'game');
      const cut = projectFilm(film, story, 'game');
      const review = projectFilm(film, story, 'review');
      expect(cut.cast).toEqual(full.cast);
      expect(cut.cast.every((a) => a.model)).toBe(true);
      expect(cut.cast.filter((a) => a.role).map((a) => a.seat)).toEqual([seat]);
      const ids = new Set(full.scenes.map((s) => s.audio));
      for (const s of cut.scenes) {
        if (s.audio) expect(ids.has(s.audio)).toBe(true);
        if (s.kind === 'thought') expect(s.seat).toBe(seat);
        if (s.cut?.kind === 'title') expect(s.cut.faces[0]).toBe(seat);
      }
      expect(cut.scenes.filter((s) => s.kind === 'thought')).toEqual(
        full.scenes.filter((s) => s.kind === 'thought'),
      );
      expect(review.scenes[0]?.kind).toBe('reveal');
      expect(review.cast.every((a) => a.role)).toBe(true);
      expect(review.cast.every((a) => a.model)).toBe(true);
      expect(review.scenes.some((s) => s.kind === 'question' && s.seat === seat)).toBe(true);
      expect(review.scenes.filter((s) => s.kind === 'question')).toHaveLength(4);
      expect(review.scenes.slice(-4, -1)).toEqual(
        projectFilm(film, 'all', 'review').scenes.slice(-3),
      );
      expect(cut.scenes.some((s) => s.kind === 'mvp' || s.kind === 'acceptance')).toBe(false);
    }
    expect(ViewpointSchema.safeParse('roles').success).toBe(false);
    expect(ViewpointSchema.safeParse('story-all').success).toBe(false);
  });
  it('赌枪只看公开对话，真开枪与诈身份的投票前镜头一致，开枪心声只留在获准的局内视角', async () => {
    const { film } = await record();
    const line = (text: string, seat: 1 | 2, title = '轮流发言') => ({
      kind: 'speech' as const,
      day: 1,
      night: false,
      out: [],
      seat,
      sheriff: 2 as const,
      marker: randomUUID(),
      title,
      text,
    });
    const claim = line('我是猎人，放逐我就开枪。', 1),
      reply = line('1号说自己是猎人，我不信。', 2, '警长归票');
    const base = { day: 1, night: false, out: [], kind: 'event' as const };
    const vote = {
      ...base,
      marker: randomUUID(),
      title: '放逐投票',
      text: '投票',
      board: { kind: 'vote' as const, votes: countVotes([{ seat: 2, target: 1 }], 2) },
    };
    const shot = { ...base, marker: randomUUID(), title: '开枪决定', text: '1 号开枪带走 2 号。' };
    const inner = {
      ...line('只有我自己知道的理由。', 1),
      kind: 'thought' as const,
      audio: randomUUID(),
    };
    const answers = film.shots.filter((s) => s.audience === 'review');
    film.shots = [
      { scene: claim, audience: 'public' },
      { scene: reply, audience: 'public' },
      { scene: vote, audience: 'public' },
      ...answers,
    ];
    const without = projectFilm(film, 'suspense', 'game');
    expect(without.scenes.at(-2)?.cut?.kind).toBe('choice');
    film.shots.splice(3, 0, { scene: inner, audience: [1] }, { scene: shot, audience: 'public' });
    const withGun = projectFilm(film, 'suspense', 'game');
    const signature = (s: (typeof withGun.scenes)[number]) => ({ ...s, marker: '' });
    expect(withGun.scenes.slice(0, -1).map(signature)).toEqual(without.scenes.map(signature));
    expect(withGun.scenes.at(-1)?.cut).toMatchObject({ kind: 'shot', shooter: 1, target: 2 });
    const review = projectFilm(film, 'suspense', 'review');
    expect(review.scenes[0]?.kind).toBe('reveal');
    expect(review.scenes[1]?.kind).toBe('question');
    expect(review.scenes.some((s) => s.audio === inner.audio || s.cut?.kind === 'shot')).toBe(
      false,
    );
    expect(projectFilm(film, 'strategy', 'game').scenes.at(-2)?.audio).toBe(inner.audio);
  });
  it('用前任警长的原话核对读徽争议，不能把验人计划当成查验结果', () => {
    const make = (title: string, text: string, patch: Partial<Scene> = {}): Scene => ({
      kind: 'speech',
      day: 2,
      night: false,
      out: [],
      sheriff: 2,
      marker: randomUUID(),
      title,
      text,
      ...patch,
    });
    const plan = make('警长归票', '今天先归8号。今晚我先验6号。', { day: 1, seat: 1, sheriff: 1 });
    const transfer = make('警徽移交', '1 号把警徽移交给 2 号', { kind: 'event' });
    const claim = make('轮流发言', '我投6号！警徽给了2号，这是在传查杀。', { seat: 4 });
    const answer = make('轮流发言', '4号，光凭一个警徽就能定查杀吗？', { seat: 6 });
    const vote = make('放逐投票', '投票', {
      kind: 'event',
      board: { kind: 'vote', votes: countVotes([{ seat: 4, target: 6 }], 2) },
    });
    const scenes = [plan, transfer, claim, answer, vote];
    const cut = (items: Scene[]) => direct({ cast: [], scenes: items });
    const result = cut(scenes);
    expect(result.faces).toEqual([4, 6]);
    expect(result.choice?.before).toBe(vote);
    expect(result.choice?.question).toBe('警徽给了 2 号。你会因此投 6 号吗？');
    expect(result.details?.get(claim.marker)?.quotes).toEqual([
      { source: plan, text: '今晚我先验6号。' },
    ]);
    expect(result.thoughts).toContain(answer);
    for (const item of scenes)
      expect(cut(scenes.filter((s) => s !== item)).title).not.toBe(result.title);
    for (const pair of [
      { ...plan, text: '听说你今晚要验6号？' },
      { ...plan, text: '今晚我验6号。今晚我验8号。' },
      { ...plan, seat: 3 as const },
      { ...transfer, text: '3 号把警徽移交给 2 号' },
      { ...claim, text: '我投6号，但警徽不代表查杀。' },
      { ...answer, text: '4号，我明天回答。' },
      { ...answer, day: 3 },
    ])
      expect(cut(scenes.map((s) => (s.marker === pair.marker ? pair : s))).title).not.toBe(
        result.title,
      );
  });
  it('两人分别宣称救过同一座号时才显示双人说法', async () => {
    const { film } = await record();
    const game = projectFilm(film, 'audience', 'game');
    const a = {
      kind: 'speech' as const,
      day: 3,
      night: false,
      out: [],
      seat: 4 as const,
      marker: randomUUID(),
      title: '轮流发言',
      text: '我是女巫，首夜救了1号。',
    };
    const b = { ...a, seat: 5 as const, marker: randomUUID(), text: '1号，救你的是我。' };
    const detail = (text: string) =>
      direct({ ...game, scenes: [a, { ...b, text }] }).details?.get(b.marker);
    expect(detail(b.text)?.quotes.map((q) => q.text)).toEqual([a.text, b.text]);
    expect(detail('4号说她救了1号。')).toBeUndefined();
    expect(detail('7号，救你的是我。')).toBeUndefined();
  });
  it('对跳对照卡只摘本人说出的完整句，不把旁人转述或推测认作查验', async () => {
    const { film } = await record();
    const game = projectFilm(film, 'audience', 'game');
    const line = (text: string, seat: 1 | 2 | 3 | 4, title = '竞选发言') => ({
      kind: 'speech' as const,
      day: 1,
      night: false,
      out: [],
      seat,
      marker: randomUUID(),
      title,
      text,
    });
    const first = line('昨晚我验了7号，是个狼人呢。后面再说。', 1);
    const other = line('我是预言家，昨晚验2号金水。', 3);
    const quoted = line('1号说「是个狼人」，3号却报了金水。', 4, '轮流发言');
    const rumor = line('听说1号验了7号是狼。', 2);
    const plan = (s: typeof other) => direct({ ...game, scenes: [first, rumor, s, quoted] });
    expect(
      plan(other)
        .details?.get(other.marker)
        ?.quotes.map((q) => q.text),
    ).toEqual(['昨晚我验了7号，是个狼人呢。']);
    expect(
      plan(other)
        .details?.get(quoted.marker)
        ?.quotes.map((q) => q.source.seat),
    ).toEqual([1, 3]);
    const question = line('昨晚验2号金水？你确定吗？', 3);
    expect(plan(question).details?.get(question.marker)).toBeUndefined();
    expect(
      plan(question)
        .details?.get(quoted.marker)
        ?.quotes.map((q) => q.source.seat),
    ).toEqual([1]);
  });
  it('视频局拒绝空刀、自刀和未确认票，第二次仍非法就停止，不替模型选人', async () => {
    for (const invalid of ['abstain', 'self', 'unconfirmed']) {
      const votes: number[] = [];
      await expect(
        recordMatch({
          gameId: randomUUID(),
          seed: 17,
          mode: 'slaughter-side',
          signal: new AbortController().signal,
          onTurn() {},
          async decide(input) {
            const { ctx, phase, feedback } = input;
            const thought = { reason: '测试刀口。' };
            if (phase === 'NIGHT_WOLF_CHAT')
              return {
                action: { type: 'WOLF_READY', seat: ctx.self.seat, ts: Date.now() },
                thought,
              };
            if (phase !== 'NIGHT_WOLVES') return { ...(await scriptedAgent(input)), thought };
            if (votes.length) expect(feedback).toContain('禁自刀、禁空刀');
            votes.push(ctx.self.seat);
            const target = ctx.legalTargets.find((n) => n !== 'abstain');
            if (!target) throw new Error('没有候选人');
            return {
              action: {
                type: 'WOLF_VOTE',
                ts: Date.now(),
                seat: ctx.self.seat,
                target:
                  invalid === 'abstain' ? 'abstain' : invalid === 'self' ? ctx.self.seat : target,
                confirmed: invalid !== 'unconfirmed',
              },
              thought,
            };
          },
        }),
      ).rejects.toThrow('行动未被引擎接受');
      expect(votes).toHaveLength(2);
      expect(votes[0]).toBe(votes[1]);
    }
  });
  it('狼队可接话或提前确认，每人仍须独立投票，其他角色看不到讨论', async () => {
    const sequence: string[] = [];
    const match = await recordMatch({
      gameId: randomUUID(),
      seed: 17,
      mode: 'slaughter-side',
      signal: new AbortController().signal,
      onTurn() {},
      async decide(input) {
        const { ctx, phase, instruction } = input;
        const seat = ctx.self.seat;
        const thought = { reason: '这是测试依据。' };
        if (ctx.self.role !== 'wolf')
          expect(ctx.privateEvents.some((e) => e.type === 'WOLF_CHAT_POSTED')).toBe(false);
        if (phase === 'NIGHT_WOLF_CHAT') {
          if (ctx.day === 1) sequence.push(instruction ?? '');
          if (instruction === CHAT_CLOSE || ctx.day > 1 || sequence.length === 5)
            return { action: { type: 'WOLF_READY', ts: Date.now(), seat }, thought };
          return {
            action: {
              type: 'WOLF_CHAT',
              ts: Date.now(),
              seat,
              text: instruction === CHAT_OPEN ? '有个提议。' : '我想补充。',
            },
            thought,
          };
        }
        if (phase === 'DAY_SPEECH') expect(instruction).toContain('回应');
        return { ...(await scriptedAgent(input)), thought };
      },
    });
    expect(sequence).toEqual([
      CHAT_OPEN,
      CHAT_OPEN,
      CHAT_OPEN,
      CHAT_REPLY,
      CHAT_REPLY,
      CHAT_REPLY,
      CHAT_CLOSE,
      CHAT_CLOSE,
    ]);
    const lines = match.events.filter((e) => e.type === 'WOLF_CHAT_POSTED');
    expect(lines).toHaveLength(5);
    const vote = match.events.find((e) => e.type === 'WOLF_VOTE_REVEALED');
    expect(vote?.payload.votes).toHaveLength(3);
  });
  it('新节目不能用不同思考强度凑九个型号，拒绝时不启动对局', async () => {
    const store = new InMemoryMetaStore();
    const app = buildApp({ studioStore: store });
    const owner = randomUUID();
    const cast = Object.fromEntries(
      CHARACTER_IDS.map((id, i) => [
        id,
        {
          provider: 'agy',
          model: i % 2 ? 'gemini-one-low' : 'gemini-one-high',
          effort: i % 2 ? 'low' : 'high',
        },
      ]),
    );
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/studio',
        headers: { cookie: 'howl_studio=' + owner },
        payload: { ...demo(), source: { kind: 'models', voice: false, cast } },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('DUPLICATE_CAST');
      expect(await store.keys(owner + '/')).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
  it('悬疑版只看公开发言，翻牌后直接开始问答，不能请求被移除的心声和发言录音', async () => {
    const { film, request } = await record();
    const proto = film.shots.find((s) => s.scene.kind === 'speech' && !s.scene.night)?.scene;
    if (!proto) throw Error('缺少公开发言');
    const ask = {
      ...proto,
      marker: randomUUID(),
      seat: 3 as const,
      sheriff: 3 as const,
      text: '8号，你为什么改票？',
    };
    const clip = randomUUID();
    const reply = {
      ...ask,
      marker: randomUUID(),
      seat: 8 as const,
      text: '3号，票型不对，我要改。',
      audio: randomUUID(),
    };
    const thought = {
      ...reply,
      marker: randomUUID(),
      kind: 'thought' as const,
      text: '只发生在当时的心声',
      audio: clip,
    };
    film.shots.splice(
      4,
      0,
      { scene: ask, audience: 'public' },
      { scene: thought, audience: [8] },
      { scene: reply, audience: 'public' },
    );
    const copy = structuredClone(film);
    const game = projectFilm(film, 'suspense', 'game');
    expect(game.cast.every((a) => a.model && !a.role)).toBe(true);
    expect(
      game.scenes.some((s) => s.kind === 'thought' || s.cut?.kind === 'replay' || s.audio === clip),
    ).toBe(false);
    const i = game.scenes.findIndex((s) => s.marker === reply.marker);
    expect(game.scenes[i - 1]?.cut?.kind).toBe('choice');
    expect(game.scenes[i]?.cut).toMatchObject({
      kind: 'detail',
      notes: [{ seat: 3, text: ask.text }],
    });
    const review = projectFilm(film, 'suspense', 'review');
    expect(review.scenes.slice(0, 3).map((s) => s.kind)).toEqual(['reveal', 'question', 'answer']);
    expect(
      review.scenes.some(
        (s) => s.audio === clip || s.audio === reply.audio || s.cut?.kind === 'replay',
      ),
    ).toBe(false);
    const open = projectFilm(film, 'strategy', 'game');
    expect(open.scenes[open.scenes.findIndex((s) => s.marker === reply.marker) - 1]?.audio).toBe(
      clip,
    );
    expect(projectFilm(film, 'all', 'game').scenes.some((s) => s.audio === clip)).toBe(false);
    expect(
      projectFilm(film, 'strategy', 'review').scenes.some((s) => s.cut?.kind === 'replay'),
    ).toBe(false);
    expect(film).toEqual(copy);
    const owner = randomUUID(),
      store = new InMemoryMetaStore(),
      key = owner + '/' + request.id;
    await store.set(key + '.film', film);
    await store.set(key + '.' + clip, Buffer.from([3, 8]).toString('base64'));
    await store.set(key + '.' + reply.audio, Buffer.from([3, 9]).toString('base64'));
    const app = buildApp({ studioStore: store });
    const audio = async (view: string, part: string, id = clip) =>
      app.inject({
        method: 'GET',
        url: ['/api/studio', request.id, view, part, id].join('/'),
        headers: { cookie: 'howl_studio=' + owner },
      });
    try {
      expect((await audio('suspense', 'game')).statusCode).toBe(404);
      expect((await audio('suspense', 'review')).statusCode).toBe(404);
      expect((await audio('suspense', 'game', reply.audio)).statusCode).toBe(200);
      expect((await audio('suspense', 'review', reply.audio)).statusCode).toBe(404);
      expect((await audio('strategy', 'game')).statusCode).toBe(200);
      expect((await audio('strategy', 'review')).statusCode).toBe(404);
    } finally {
      await app.close();
    }
    for (const actor of film.cast) actor.role = 'wolf';
    film.shots = film.shots.filter((s) => s.audience === 'public');
    const omitMarker = (reel: typeof game) => reel.scenes.map((s) => ({ ...s, marker: '' }));
    expect(omitMarker(projectFilm(film, 'suspense', 'game'))).toEqual(omitMarker(game));
  });

  it('正片在不同对局中保留规则速览、完整票型、配对问答、并列感言和夜间权限', async () => {
    for (const seed of [3, 8, 42]) {
      const { film } = await record(seed);
      const original = projectFilm(film, 'all', 'game');
      const ending = projectFilm(film, 'all', 'review');
      for (const view of ['strategy', 'suspense'] as const) {
        const game = projectFilm(film, view, 'game');
        expect(game.scenes.filter((s) => s.kind === 'opening').map((s) => s.cut?.kind)).toEqual([
          'lineup',
          'brief',
        ]);
        expect(game.cast.every((a) => !!a.role === (view === 'strategy'))).toBe(true);
        expect(game.scenes.filter((s) => s.board?.kind === 'vote')).toEqual(
          original.scenes.filter((s) => s.board?.kind === 'vote'),
        );
        const review = projectFilm(film, view, 'review');
        expect(review.scenes.slice(0, 9).map((s) => s.kind)).toEqual([
          'reveal',
          'question',
          'answer',
          'question',
          'answer',
          'question',
          'answer',
          'question',
          'answer',
        ]);
        const q = review.scenes.filter((s) => s.kind === 'question');
        expect(q).toHaveLength(4);
        for (const entry of q)
          expect(review.scenes[review.scenes.indexOf(entry) + 1]).toMatchObject({
            kind: 'answer',
            seat: entry.target,
            target: entry.seat,
          });
        expect(review.scenes.find((s) => s.kind === 'verdict')?.board).toMatchObject({
          kind: 'vote',
        });
        expect(review.scenes.filter((s) => s.kind === 'closing')).toEqual(
          ending.scenes.filter((s) => s.kind === 'closing'),
        );
        expect(review.scenes.slice(-4, -1)).toEqual(ending.scenes.slice(-3));
        expect(review.scenes.at(-1)?.cut?.kind).toBe('outro');
        expect(game.scenes.some((s) => s.title === '女巫用药')).toBe(view === 'strategy');
      }
    }
  });

  it('九席都经投影行动，事件能独立重放，九人问答与票选均在终局后', async () => {
    const { match, review, film } = await record();
    expect(match.state.phase).toBe('FINISHED');
    expect(match.state.seats.every((s) => !s.isPlayer && s.personaId)).toBe(true);
    expect(new Set(match.state.seats.map((s) => s.personaId)).size).toBe(9);
    expect(replay(match.events)).toEqual(match.state);
    expect(
      new Set(match.events.flatMap((e) => (e.type === 'AI_THOUGHT' ? [e.payload.seat] : []))),
    ).toEqual(new Set(SEAT_IDS));
    expect(match.events.some((e) => e.type === 'REJECTED' || e.type === 'DEGRADED')).toBe(false);
    expect(review.filter((l) => l.kind === 'question').map((l) => l.seat)).toEqual(SEAT_IDS);
    expect(review.filter((l) => l.kind === 'answer').length).toBe(9);
    expect(review.slice(-4).map((l) => l.kind)).toEqual([
      'closing',
      'mvp',
      'acceptance',
      'acceptance',
    ]);
    expect(review.slice(-2).map((l) => l.seat)).toEqual([2, 3]);
    const full = projectFilm(film, 'all', 'game');
    expect(full.scenes.some((s) => s.title === '狼队讨论')).toBe(true);
    for (const view of [...CHARACTER_IDS, 'all', 'audience'] as const) {
      const game = projectFilm(film, view, 'game');
      const end = projectFilm(film, view, 'review');
      const main = game.cast.find((a) => a.character === view);
      expect(game.cast.filter((s) => s.model)).toHaveLength(9);
      expect(game.cast.filter((s) => s.role)).toHaveLength(main ? 1 : view === 'audience' ? 0 : 9);
      expect(end.cast.filter((s) => s.model)).toHaveLength(9);
      expect(end.cast.filter((s) => s.role)).toHaveLength(9);
      expect(end.scenes[0]?.kind).toBe('reveal');
      expect(end.scenes[1]?.kind).toBe('question');
      expect(end.scenes.slice(-3).map((s) => s.kind)).toEqual(['mvp', 'acceptance', 'acceptance']);
      expect(game.scenes.some((s) => s.kind === 'mvp' || s.kind === 'acceptance')).toBe(false);
      expect(end.scenes.some((s) => s.kind === 'thought')).toBe(false);
      if (view === 'audience') expect(game.scenes.some((s) => s.kind === 'thought')).toBe(false);
      expect(JSON.stringify(game)).not.toMatch(
        /"seed"|"reason"|"delivery"|reasoning_content|"audience"|speechJa|"reveal"/,
      );
      if (view === 'audience' || main) {
        const privateThoughts = game.scenes.filter((s) => s.kind === 'thought');
        if (main) {
          expect(main.model).toBe('Model-' + main.seat);
          expect(main.role).toBeDefined();
          expect(privateThoughts.length).toBeGreaterThan(0);
        }
        expect(privateThoughts.every((s) => s.seat === main?.seat)).toBe(true);
        if (main?.role !== 'wolf')
          expect(game.scenes.some((s) => s.title === '狼队讨论')).toBe(false);
        if (main?.role !== 'seer')
          expect(game.scenes.some((s) => s.board?.kind === 'check')).toBe(false);
        if (main?.role !== 'witch')
          expect(game.scenes.some((s) => s.board?.kind === 'potion')).toBe(false);
      }
    }
  });

  it.each(['slaughter-side', 'slaughter-all'] as const)(
    '片头按本局 %s 介绍规则，不暴露座位或触发配音',
    async (mode) => {
      const { film, recordings } = await record(17, mode);
      const intro = film.shots.slice(0, 3).map((s) => s.scene);
      expect(intro.map((s) => s.rules?.page)).toEqual([1, 2, 3]);
      expect(
        intro.every((s) => s.kind === 'opening' && s.night && !s.seat && !s.audio && !s.board),
      ).toBe(true);
      expect(recordings.some(({ scene }) => scene.rules)).toBe(false);
      expect(intro[0]?.title).toContain(mode === 'slaughter-side' ? '屠边' : '屠城');
      expect(intro[0]?.text).toContain(
        mode === 'slaughter-side' ? '神职全部出局，或让村民全部出局' : '所有好人出局',
      );
      expect(intro[0]?.text).toContain('禁自刀、禁空刀');
      expect(intro[0]?.text).toContain('双方都达成胜利条件，狼人获胜');
      expect(intro[1]?.text).toMatch(
        /解药、毒药各一瓶，每夜最多用一瓶，全程不能自救。[\s\S]*被毒不能开枪[\s\S]*按中毒处理/,
      );
      expect(intro[2]?.text).toMatch(
        /先竞选，再公布首夜死讯[\s\S]*1\.5 票[\s\S]*仅限首夜[\s\S]*白天被放逐[\s\S]*跳过遗言和开枪/,
      );
      for (const view of [...CHARACTER_IDS, 'all', 'audience'] as const) {
        const game = projectFilm(film, view, 'game').scenes;
        expect(game[0]?.cut).toEqual({
          kind: 'lineup',
          seconds: view === 'audience' ? 5.5 : view === 'all' ? 7.5 : 4,
        });
        expect(game[1]?.cut).toMatchObject({
          kind: 'brief',
          seconds: 5.5,
          deck: '3 狼　3 神　3 民',
          wolfRule: '为降低对局复杂度，狼队每夜必刀一名非狼，禁自刀、禁空刀。',
          reference: intro.map(({ title, text }) => ({ title, text })),
        });
        expect(game[1]?.text).toMatch(
          /全程不能自救[\s\S]*中毒不能开枪[\s\S]*首夜被刀或被毒、白天被放逐[\s\S]*1\.5 票/,
        );
        expect(game[2]?.kind).not.toBe('opening');
        expect(game.filter((s) => s.rules)).toHaveLength(0);
        expect(projectFilm(film, view, 'review').scenes.some((s) => s.rules)).toBe(false);
      }
    },
  );

  it('归票提示跟随警徽，投票头像只取自公开的首次计票与重投事件', async () => {
    const { match, film, recordings } = await record();
    const { scenes } = projectFilm(film, 'audience', 'game');
    const boards = scenes.filter((s) => s.board);
    expect(boards.slice(0, 4).map((s) => s.board?.kind)).toEqual([
      'candidates',
      'withdrawn',
      'vote',
      'elected',
    ]);
    expect(boards.every((s) => !s.seat && !s.audio)).toBe(true);
    expect(recordings.some((r) => r.scene.board)).toBe(false);
    const stages = boards.filter((s) => s.board?.kind === 'final');
    const starts = match.events.filter(
      (e) => e.type === 'PHASE_CHANGED' && e.payload.to === 'DAY_SHERIFF_FINAL_SPEECH',
    );
    expect(stages).toHaveLength(starts.length);
    expect(new Set(stages.map((s) => s.sheriff)).size).toBeGreaterThan(1);
    for (const s of stages) {
      const next = scenes[scenes.indexOf(s) + 1];
      expect(next).toMatchObject({
        title: '警长归票',
        seat: s.sheriff,
        kind: 'speech',
        day: s.day,
      });
    }
    const votes = boards.filter((s) => s.board?.kind === 'vote');
    expect(votes.some((s) => s.title.includes('平票重投'))).toBe(true);
    const shown = votes.map((s) => (s.board?.kind === 'vote' ? s.board.votes : []));
    const announced = match.events.flatMap((e) => {
      if (e.type === 'SHERIFF_VOTE_REVEALED') return [countVotes(e.payload.votes, null)];
      if (e.type === 'VOTE_REVEALED') return [e.payload.countedVotes];
      return [];
    });
    expect(shown).toEqual(announced);
    expect(shown.flat().some((v) => v.halfVotes === 3)).toBe(true);
    for (const view of [...CHARACTER_IDS, 'all'] as const) {
      expect(projectFilm(film, view, 'game').scenes.filter((s) => s.board && !s.night)).toEqual(
        boards,
      );
    }
  });

  it.each([2, 17])(
    '逐夜核对全知、普通观众和九人视角的行动、心声及先后次序（种子 %i）',
    async (seed) => {
      const { match, film } = await record(seed);
      const scenes = (view: Parameters<typeof projectFilm>[1]) =>
        projectFilm(film, view, 'game').scenes;
      const full = scenes('all');
      const cards = full.filter((s) => s.night && s.board);
      expect(cards.filter((s) => s.board?.kind === 'attack').map((s) => s.board)).toMatchObject(
        match.events.flatMap((e) =>
          e.type === 'WOLF_KILL_CHOSEN' ? [{ target: e.payload.target }] : [],
        ),
      );
      expect(cards.filter((s) => s.board?.kind === 'check').map((s) => s.board)).toMatchObject(
        match.events.flatMap((e) => (e.type === 'SEER_CHECKED' ? [e.payload] : [])),
      );
      const ballots = cards.flatMap((s) => (s.board?.kind === 'nightVote' ? [s.board] : []));
      expect(ballots.some((b) => b.tied?.length)).toBe(true);
      expect(ballots.map((b) => b.votes)).toEqual(
        match.events.flatMap((e) =>
          e.type === 'WOLF_VOTE_REVEALED'
            ? [e.payload.votes.map(({ seat, target }) => ({ seat, target }))]
            : [],
        ),
      );
      const potions = cards.flatMap((s) => (s.board?.kind === 'potion' ? [s.board] : []));
      if (seed === 2) expect(potions.map((b) => b.potion)).toEqual(['poison', 'heal', 'none']);
      expect(potions.map((b) => b.knownKillTarget)).toEqual(
        match.decisions.flatMap((d) => (d.witch ? [d.witch.knownKillTarget] : [])),
      );
      const skills = cards.filter((s) => s.board?.kind === 'check' || s.board?.kind === 'potion');
      const os = full.filter((s) => s.kind === 'thought');
      expect(os).toEqual(skills.map((s) => full[full.indexOf(s) - 1]));
      for (const s of skills) {
        const b = s.board;
        if (b?.kind !== 'check' && b?.kind !== 'potion') throw Error('缺少行动');
        expect(full[full.indexOf(s) - 1]).toMatchObject({
          day: s.day,
          night: true,
          seat: b.actor,
          kind: 'thought',
        });
        if (b.kind === 'potion') {
          const attack = cards.find((c) => c.day === s.day && c.board?.kind === 'attack')?.board;
          expect(b.knownKillTarget).toBe(attack?.kind === 'attack' ? attack.target : null);
        }
      }
      const chat = full.filter((s) => s.night && s.kind === 'speech');
      expect(chat.map((s) => s.text)).toEqual(
        match.events.flatMap((e) => (e.type === 'WOLF_CHAT_POSTED' ? [e.payload.text] : [])),
      );
      for (const actor of [...film.cast, undefined]) {
        const visible = scenes(actor?.character ?? 'audience');
        expect(visible.filter((s) => s.night && s.kind === 'speech')).toEqual(
          actor?.role === 'wolf' ? chat : [],
        );
        expect(visible.filter((s) => s.night && s.board)).toEqual(
          cards.filter((s) => {
            const b = s.board;
            if (b?.kind === 'check' || b?.kind === 'potion') return b.actor === actor?.seat;
            return actor?.role === 'wolf';
          }),
        );
        if (actor?.role === 'witch' || actor?.role === 'seer')
          expect(visible.filter((s) => s.night && s.kind === 'thought')).toEqual(
            os.filter((s) => s.seat === actor.seat),
          );
      }
    },
  );

  it('夜间查验心声只录一次，供本人及全知视角复用', async () => {
    const { request, signal, match, recordings, film } = await record();
    const progress = initialProgress(request);
    const os = recordings.find(
      (r) =>
        r.scene.kind === 'thought' &&
        r.scene.night &&
        film.cast.some((a) => a.role === 'seer' && a.seat === r.scene.seat),
    );
    if (!os) throw Error('测试局缺少独白');
    os.take = { ja: '本当かな。' };
    let calls = 0;
    await dub(
      recordings,
      match.state.seed,
      { progress, signal, async saveAudio() {} },
      async (r) => {
        calls++;
        expect(r.text).toBe('本当かな。');
        expect(r.instruction).toContain('心里的独白');
        return { ok: true, audio: new Uint8Array([1]), contentType: 'audio/mpeg' };
      },
    );
    const clip = os.scene.audio;
    expect(clip).toBeTruthy();
    for (const v of ['all', 'audience'] as const)
      expect(projectFilm(film, v, 'game').scenes.some((s) => s.audio === clip)).toBe(
        v !== 'audience',
      );
    for (const v of ['all', 'audience', ...CHARACTER_IDS] as const)
      expect(projectFilm(film, v, 'review').scenes.every((s) => s.audio !== clip)).toBe(true);
    for (const a of film.cast) {
      expect(projectFilm(film, a.character, 'game').scenes.some((s) => s.audio === clip)).toBe(
        a.seat === os.scene.seat,
      );
    }
    expect(calls).toBe(1);
    expect(progress.missing).toBe(recordings.length - 1);
  });

  it('知道配音编号也只能通过所属片库和获准的视角、段落播放', async () => {
    const { request, film } = await record();
    const first = film.shots.find((s) => s.scene.kind === 'thought' && !s.scene.night)?.scene;
    const witch = film.shots.find(
      ({ scene }) =>
        scene.kind === 'thought' &&
        scene.night &&
        film.cast.some((a) => a.role === 'witch' && a.seat === scene.seat),
    )?.scene;
    if (!witch) throw Error('缺少用药心声');
    const secret = randomUUID();
    witch.audio = secret;
    const focal = film.cast.find((actor) => actor.seat === first?.seat);
    if (!first || !focal) throw Error('缺少心声');
    const clip = randomUUID();
    first.audio = clip;
    const owner = randomUUID();
    const store = new InMemoryMetaStore();
    const key = owner + '/' + request.id;
    await store.set(key + '.film', film);
    await store.set(key + '.' + clip, Buffer.from([12, 34]).toString('base64'));
    await store.set(key + '.' + secret, Buffer.from([7, 8]).toString('base64'));
    const app = buildApp({ studioStore: store });
    const audio = async (view: string, part: string, browser = owner, id = clip) =>
      app.inject({
        method: 'GET',
        url: ['/api/studio', request.id, view, part, id].join('/'),
        headers: { cookie: 'howl_studio=' + browser },
      });
    try {
      for (const actor of film.cast) {
        expect((await audio(actor.character, 'game', owner, secret)).statusCode).toBe(
          actor.role === 'witch' ? 200 : 404,
        );
      }
      for (const view of ['all', 'audience', 'strategy', 'suspense']) {
        expect((await audio(view, 'game', owner, secret)).statusCode).toBe(
          view === 'audience' || view === 'suspense' ? 404 : 200,
        );
        expect((await audio(view, 'review', owner, secret)).statusCode).toBe(404);
      }
      const own = await audio(focal.character, 'game');
      expect(own.rawPayload).toEqual(Buffer.from([12, 34]));
      expect(own.headers['cache-control']).toContain('no-store');
      expect((await audio('audience', 'game')).statusCode).toBe(404);
      expect((await audio('suspense', 'game')).statusCode).toBe(404);
      expect((await audio(focal.character, 'game', randomUUID())).statusCode).toBe(404);
      expect((await audio(focal.character, 'review')).statusCode).toBe(404);
      expect((await audio('audience', 'review')).statusCode).toBe(404);
      expect((await audio('all', 'game')).statusCode).toBe(404);
      expect((await audio('roles', 'game')).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('真实模式同一局调用同一席位的模型，不追加翻译调用', async () => {
    const source = {
      kind: 'models',
      voice: false,
      cast: Object.fromEntries(
        CHARACTER_IDS.map((id) => [id, { provider: 'codex', model: 'gpt-test', effort: 'low' }]),
      ),
    };
    const request = StudioRequestSchema.parse({ ...demo(), source });
    let requests = 0;
    const signal = new AbortController().signal;
    const cast = players(request, 22, {
      signal,
      beforeRequest() {
        requests++;
      },
    });
    const cfg = cast.configFor(1);
    const { result } = await import('@server/llm/local/protocol');
    const { createLlmAgent } = await import('@server/ai/agent');
    const { project } = await import('@server/project');
    const { match } = await record(22);
    const seat = match.state.seats[0]?.seat;
    if (!seat) throw Error();
    const ctx = project({
      state: match.state,
      observer: seat,
      events: match.events,
      pending: null,
    });
    const id = ctx.self.characterId;
    if (!id) throw Error();
    const agent = createLlmAgent({
      gameId: request.id,
      mode: request.mode,
      seq: () => 1,
      config: {
        ...cfg,
        local: {
          async close() {},
          async run(input) {
            expect(input.system).toContain(CHARACTERS[id].name);
            expect(input.task).toBe('scene');
            return result(
              JSON.stringify({
                action: 'speak',
                reason: '我的心声',
                reasonJa: '本当かな。',
                speech: '我投1号。',
                speechJa: '2番に入れる。',
                delivery: { emotion: 'firm', intensity: 2 },
              }),
            );
          },
        },
      },
    });
    const decision = await agent({ ctx, seat, phase: 'DAY_SPEECH', signal });
    expect(decision.thought?.reasonJa).toBe('本当かな。');
    expect(decision.delivery?.emotion).toBe('firm');
    expect(requests).toBe(1);
    await cast.close();
  });
});

it('自动局的 DeepSeek 决策和复盘均不附加应用 token 限额，普通对局保留原设置', async () => {
  const { match } = await record(9);
  const { decide } = await import('@server/llm/client');
  const { completeText } = await import('@server/llm/complete-text');
  const { DEFAULT_LLM_CONFIG, studioConfig } = await import('@server/llm/config');
  const { project } = await import('@server/project');
  const ctx = project({ state: match.state, events: match.events, observer: 1, pending: null });
  const config = studioConfig(
    { ...DEFAULT_LLM_CONFIG, apiKey: 'test' },
    { signal: new AbortController().signal, beforeRequest() {} },
  );
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: typeof fetch = async (req, init) => {
    const body = req instanceof Request ? await req.text() : String(init?.body);
    bodies.push(JSON.parse(body));
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ action: 'none', reason: '本轮不用药' }) } }],
    });
  };
  await decide({ config, fetchImpl }, { gameId: 'g', seq: 1, ctx, mode: 'slaughter-side' });
  const context = { gameId: 'g', seat: 1, fetchImpl };
  await completeText(config, [{ role: 'user', content: '复盘' }], context);
  await completeText(
    { ...DEFAULT_LLM_CONFIG, apiKey: 'test' },
    [{ role: 'user', content: '复盘' }],
    context,
  );
  expect(bodies).toHaveLength(3);
  expect(bodies[0]).not.toHaveProperty('max_tokens');
  expect(bodies[1]).not.toHaveProperty('max_tokens');
  expect(bodies[2]).toHaveProperty('max_tokens', DEFAULT_LLM_CONFIG.maxOutputTokens);
});

describe('片库隔离与任务生命周期', () => {
  it('预览后只给选定剪辑配音，中断可补缺，重发、越权和重启均不能触发重复合成', async () => {
    const { film, recordings, match, request } = await record(17);
    const visible = new Set(projectFilm(film, 'suspense', 'game').scenes.map((s) => s.marker));
    const [a, b] = recordings.filter((r) => visible.has(r.scene.marker));
    const other = recordings.find((r) => r.scene.night && r.scene.kind === 'speech');
    if (!a || !b || !other) throw Error('测试局缺少夜聊或公开发言');
    a.take = { ja: 'テスト一。' };
    b.take = { ja: 'テスト二。' };
    other.take = { ja: '非公開のテスト。' };
    const store = new InMemoryMetaStore(),
      owner = randomUUID(),
      key = owner + '/' + request.id;
    const headers = { cookie: 'howl_studio=' + owner };
    const calls: string[] = [];
    const app = Fastify();
    vi.stubEnv('HOWL_FAKE_AI', '0');
    const available = vi.spyOn(tts, 'isVoiceTtsConfigured').mockReturnValue(true);
    const voice = vi.spyOn(tts, 'synthesizeVoice').mockImplementation(async (input, opt) => {
      calls.push(input.text);
      if (calls.length === 2)
        await new Promise<void>((resolve) =>
          opt?.signal?.addEventListener('abort', () => resolve(), { once: true }),
        );
      return { ok: true, audio: new Uint8Array([1, 2, calls.length]), contentType: 'audio/mpeg' };
    });
    let matches = 0;
    studioRoutes(app, store, true, async (_, job) => {
      matches++;
      job.progress.voiced = true;
      await job.prepare?.({ film, recordings, seed: match.state.seed });
      return film;
    });
    const library = async () =>
      (await app.inject({ method: 'GET', url: '/', headers })).json().productions[0];
    const url = '/' + request.id + '/dub';
    const send = (token: string, scope = 'suspense') =>
      app.inject({ method: 'POST', url, headers, payload: { token, scope } });
    try {
      expect(
        (await app.inject({ method: 'POST', url: '/', headers, payload: request })).statusCode,
      ).toBe(202);
      await expect.poll(async () => (await library()).status).toBe('ready');
      const offer = (await library()).offer;
      expect(offer).toMatchObject({ library: 3, suspense: 2 });
      expect(calls).toEqual([]);
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers: { cookie: 'howl_studio=' + randomUUID() },
            payload: { token: offer.token, scope: 'library' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers,
            payload: { token: offer.token, scope: 'library', text: '不能注入' },
          })
        ).statusCode,
      ).toBe(400);
      const two = await Promise.all([send(offer.token), send(offer.token)]);
      expect(two.map((r) => r.statusCode).sort()).toEqual([202, 409]);
      await expect.poll(() => calls.length).toBe(2);
      const stop = await app.inject({ method: 'POST', url: '/' + request.id + '/cancel', headers });
      expect(stop.json()).toMatchObject({ status: 'ready', recordings: 1 });
      const first = a.scene.audio;
      expect(first).toBeTruthy();
      const next = (await library()).offer;
      expect(next).toMatchObject({ library: 2, suspense: 1 });
      expect((await send(offer.token)).statusCode).toBe(409);
      expect((await send(next.token)).statusCode).toBe(202);
      await expect.poll(async () => (await library()).status).toBe('ready');
      expect((await library()).offer).toMatchObject({ library: 1, suspense: 0 });
      expect(a.scene.audio).toBe(first);
      expect(b.scene.audio).toBeTruthy();
      expect(other.scene.audio).toBeUndefined();
      expect(calls).toEqual(['テスト一。', 'テスト二。', 'テスト二。']);
      expect(matches).toBe(1);
      for (const k of await store.keys(owner + '/'))
        expect(JSON.stringify(await store.get(k))).not.toMatch(
          /テスト|reasonJa|speechJa|"take"|"offer"/,
        );
      await app.close();
      const again = Fastify();
      studioRoutes(again, store, true);
      try {
        const prev = await store.get<Record<string, unknown>>(key);
        await store.set(key, { ...prev, status: 'dubbing', recordings: 0 });
        const status = (await again.inject({ method: 'GET', url: '/', headers })).json()
          .productions[0];
        expect(status).toMatchObject({ status: 'ready', recordings: 2 });
        expect(status.offer).toBeUndefined();
        expect(
          (
            await again.inject({
              method: 'GET',
              url: '/' + request.id + '/suspense/game/' + first,
              headers,
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await again.inject({
              method: 'POST',
              url,
              headers,
              payload: { token: next.token, scope: 'library' },
            })
          ).statusCode,
        ).toBe(409);
        expect(calls).toHaveLength(3);
      } finally {
        await again.close();
      }
    } finally {
      await app.close();
      available.mockRestore();
      voice.mockRestore();
      vi.unstubAllEnvs();
    }
  });
  it('日语余稿到期即不可领取，只保留已有镜头', async () => {
    const { film, recordings } = await record();
    const first = recordings[0];
    if (!first) throw Error('缺少镜头');
    first.take = { ja: 'テスト。' };
    const desk = new DubbingShelf();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      desk.keep('key', { film, recordings, seed: 17 });
      const offer = desk.offer('key');
      expect(offer?.library).toBe(1);
      clock.mockReturnValue(now + OFFER_MS);
      expect(desk.take('key', { token: offer?.token ?? '', scope: 'library' })).toBeUndefined();
      expect(desk.offer('key')).toBeUndefined();
    } finally {
      clock.mockRestore();
      desk.close();
    }
  });
  it('同一制作单幂等，跨浏览器和非本机不可读，服务重开后同一片库仍可播放', async () => {
    const path = await mkdtemp(join(tmpdir(), 'howl-studio-'));
    const open = () => buildApp({ studioStore: new StudioStore(path) });
    let app = open();
    try {
      const url = '/api/studio';
      const library = await app.inject({ method: 'GET', url });
      const cookie = String(library.headers['set-cookie']).split(';')[0] ?? '';
      const payload = demo();
      const create = () => app.inject({ method: 'POST', url, headers: { cookie }, payload });
      const answers = await Promise.all([create(), create()]);
      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 202]);
      const game = url + '/' + payload.id + '/audience/game';
      const get = () => app.inject({ method: 'GET', url: game, headers: { cookie } });
      await expect.poll(async () => (await get()).statusCode).toBe(200);
      const before = ReelSchema.parse((await get()).json());
      await app.close();
      app = open();
      expect((await get()).json()).toEqual(before);
      expect((await create()).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: game })).statusCode).toBe(404);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: game,
            headers: { cookie, origin: 'https://outside.invalid' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers: { cookie },
            payload: { ...payload, seed: 1 },
          })
        ).statusCode,
      ).toBe(400);
    } finally {
      await app.close();
      await rm(path, { recursive: true, force: true });
    }
  });
  it('取消未完成的制作会送达模型，并且相同请求不能再次开始', async () => {
    const app = Fastify();
    let requests = 0;
    studioRoutes(app, new InMemoryMetaStore(), false, async (_request, job) => {
      requests++;
      await new Promise<void>((resolve) =>
        job.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      throw Error('cancelled');
    });
    try {
      const cookie = 'howl_studio=' + randomUUID();
      const payload = demo();
      const submit = () => app.inject({ method: 'POST', url: '/', headers: { cookie }, payload });
      expect((await submit()).statusCode).toBe(202);
      const stopped = await app.inject({
        method: 'POST',
        url: '/' + payload.id + '/cancel',
        headers: { cookie },
      });
      expect(stopped.json().status).toBe('cancelled');
      expect((await submit()).json().status).toBe('cancelled');
      expect(requests).toBe(1);
    } finally {
      await app.close();
    }
  });
});
