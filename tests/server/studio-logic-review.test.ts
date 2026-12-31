import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { Reel, Scene } from '@shared/studio';
import { FAMILY_IDS } from '@shared/studio-families';
import { prepareAfterword } from '../../scripts/episode/afterword';
import { EditListSchema, trimDaylight } from '../../scripts/episode/editor';
import {
  applyAddresses,
  checkLogic,
  checkedTakes,
  logicSheet,
  reviewTemplate,
} from '../../scripts/episode/logic-review';

const cast = SEAT_IDS.map((seat, k) => ({
  seat,
  character: CHARACTER_IDS[k] ?? assert.fail(),
  family: FAMILY_IDS[k] ?? assert.fail(),
  model: 'M' + seat,
}));
function say(seat: SeatId, text: string): Scene {
  return {
    marker: randomUUID(),
    kind: 'speech',
    title: '轮流发言',
    text,
    seat,
    day: 1,
    night: false,
    out: [],
  };
}
const reel = (...scenes: Scene[]): Reel => ({ cast, scenes });
const reveal: Scene = {
  marker: randomUUID(),
  kind: 'reveal',
  title: '翻牌',
  text: '胜负已定',
  day: 2,
  night: false,
  out: [],
};
const post = reel(reveal);
const decision = (i: number, evidence: { i: number; text: string }[] = []) => ({
  i,
  status: '通过',
  reasoning: '按实际发言顺序核对',
  delivery: '反问，保留不确定性',
  evidence,
});
const why = '真预言家撞见对跳，白天就该把我拍死，不用花一夜去验。';

function debate() {
  const first = say(5, '我预言家，警徽流先8后9。');
  const next = say(8, '我预言家。她给自己留了一晚回旋。' + why);
  const last = say(1, '8号，你还没跳呢，她怎么知道？');
  const q = { marker: next.marker, text: why };
  const address = {
    marker: last.marker,
    from: '8号，',
    to: 'Qwen，你说她“给自己留了一晚回旋”。可',
    cite: { marker: next.marker, text: '给自己留了一晚回旋' },
  };
  const edit = EditListSchema.parse({
    version: 1,
    adjustments: [address],
    notes: [{ at: last.marker, label: '先后', quotes: [q] }],
  });
  const live = reel(first, next, last);
  const scene: Scene = {
    ...last,
    cut: { kind: 'detail', label: '先后', notes: [{ seat: 8, text: why }] },
  };
  const review = reel(reveal, { ...last, cut: { kind: 'replay' } });
  const cut = applyAddresses(reel(first, next, scene), review, edit);
  const sheet = logicSheet(live, cut.game, cut.review, edit, review);
  const record = {
    version: 1,
    revision: sheet.revision,
    decisions: [
      decision(0),
      decision(1, [{ i: 0, text: first.text }]),
      decision(2, [{ i: 1, text: next.text }]),
    ],
  };
  return { first, next, last, live, review, cut, edit, sheet, record, address };
}

describe('Agent 逐句逻辑审片', () => {
  it('先后手相同，称呼落在相同座号，引用和揭晓后回放都能查到正片原话', () => {
    const { live, cut, edit, sheet, record, last } = debate();
    expect(sheet.live.publicCut[2]).toMatchObject({
      original: last.text,
      text: 'Qwen，你说她“给自己留了一晚回旋”。可你还没跳呢，她怎么知道？',
    });
    expect(sheet.live.references.map((x) => x.text)).toEqual([why, '给自己留了一晚回旋']);
    expect(sheet.post[0]?.replayOf).toBe(2);
    const blank = reviewTemplate(sheet);
    expect(blank.decisions.map((d) => d.i)).toEqual([0, 1, 2]);
    expect(blank.decisions[2]?.evidence).toContainEqual({ i: 1, text: why });
    expect(() => checkLogic(sheet, blank)).toThrow();
    expect(checkLogic(sheet, record)).toMatchObject({ count: 3, noTurn: [] });
    expect(live.scenes[2]?.text).toBe(last.text);
    expect(() => logicSheet(live, cut.game, reel(reveal, last), edit)).toThrow(/回放/);
  });
  it('原局有这句话，但正片剪掉了质疑依据，带卡或只在决定里引用都会拦下', () => {
    const { live, cut, next, edit, record, sheet } = debate();
    const shorter = trimDaylight(cut.game, live, {
      ...edit,
      subtitles: {
        charactersPerSecond: 6,
        trims: [{ marker: next.marker, keep: ['她给自己留了一晚回旋。'] }],
      },
    });
    expect(() => logicSheet(live, shorter, cut.review, edit)).toThrow(/提示卡/);
    const lost = logicSheet(
      live,
      {
        ...shorter,
        scenes: shorter.scenes.map((s) => {
          const { cut, ...plain } = s;
          return cut?.kind === 'detail' ? plain : s;
        }),
      },
      cut.review,
    );
    expect(() => checkLogic(lost, { ...record, revision: lost.revision })).toThrow(/没听到/);
    expect(() =>
      checkLogic(sheet, { ...record, decisions: [decision(0), decision(1), decision(2)] }),
    ).toThrow(/逐条核对/);
  });
  it('不能借称呼换人、加戏、动验人顺序、冒充本人或用没播过的引文', () => {
    const { live, edit, address, first, last } = debate();
    const change = (fields: Partial<typeof address>) =>
      applyAddresses(live, post, { ...edit, adjustments: [{ ...address, ...fields }] });
    expect(change({ to: 'Qwen，你刚才说“给自己留了一晚回旋”。' }).game.scenes[2]?.text).toContain(
      '你刚才说',
    );
    expect(() => change({ to: address.to.replace('Qwen', 'Grok') })).toThrow(/同一席/);
    expect(() => change({ to: 'Qwen，你说她早就知道。' + address.to.slice(5) })).toThrow(
      /逐字引用/,
    );
    expect(() => change({ cite: { ...address.cite, marker: first.marker } })).toThrow(/逐字引用/);
    const apply = (marker: string, from: string, to: string) =>
      applyAddresses(live, post, { version: 1, adjustments: [{ marker, from, to }] });
    expect(() => apply(first.marker, '8', 'Qwen')).toThrow(/同一席/);
    expect(() => apply(first.marker, '我', '本喵')).toThrow(/同一席/);
    expect(() => apply(last.marker, '8号', 'Qwen 我同意你')).toThrow(/同一席/);
    const voice = reel({ ...last, audio: randomUUID() });
    expect(() => applyAddresses(voice, post, edit)).toThrow(/独立/);
  });
  it('不拿片头或未来当成已知信息，忽略临时片头标识，剪掉正片原句时拒绝预告', () => {
    const { live, first, last, next, record, sheet } = debate();
    const teaser = (): Scene => ({ ...first, marker: randomUUID(), cut: { kind: 'teaser' } });
    const withIntro = () => logicSheet(live, reel(teaser(), first, next, last), post);
    expect(withIntro().revision).toBe(withIntro().revision);
    expect(() => logicSheet(live, reel(teaser(), next, last), post)).toThrow(/片头/);
    expect(() => logicSheet(live, reel(next, first, last), post)).toThrow(/顺序/);
    expect(() => logicSheet(live, reel({ ...first, seat: 3 }, next, last), post)).toThrow(/发言人/);
    expect(() =>
      checkLogic(sheet, { ...record, decisions: [decision(0, [{ i: 1, text: why }])] }),
    ).toThrow(/未来/);
  });
  it('分开公开信息与揭晓后的心声，复盘问题换了对象便失效', () => {
    const { live } = debate();
    const mind: Scene = { ...say(1, '我另有打算'), kind: 'thought' };
    const q: Scene = { ...say(2, '你当时怎么想？'), kind: 'question', target: 1 };
    const all = reel(mind, ...live.scenes);
    const show = logicSheet(live, all, reel(reveal, mind, q));
    expect(JSON.stringify(show.live)).not.toContain(mind.text);
    expect(show.post[0]?.text).toBe(mind.text);
    expect(() => logicSheet(live, all, reel(mind))).toThrow(/先揭晓/);
    expect(() =>
      logicSheet(
        live,
        all,
        reel(reveal, mind, { ...q, target: 2 }),
        undefined,
        reel(reveal, mind, q),
      ),
    ).toThrow(/问答对象/);
  });
  it('审片决定必须完整对应当前剪辑，重复、遗漏或沿用旧决定都不能通过', () => {
    const { record, sheet, live } = debate();
    expect(() => checkLogic(sheet, { ...record, revision: 'old' })).toThrow(/已变/);
    expect(() => checkLogic(sheet, { ...record, decisions: [decision(0)] })).toThrow(/未审/);
    expect(() => checkLogic(sheet, { ...record, decisions: [decision(0), decision(0)] })).toThrow(
      /重复/,
    );
    expect(() => checkLogic(logicSheet(live, live, post), record)).toThrow(/已变/);
  });
  it('把原局没有再次轮到和剪掉了一次回答分开处理', () => {
    const lead = say(1, '你为什么投她？'),
      ask = say(3, '倒是你，今天出谁？'),
      end = say(6, '她仍只追问3号。');
    const publicGame = reel(lead, ask, end);
    const sheet = logicSheet(publicGame, publicGame, post);
    const last = { ...decision(2, [{ i: 1, text: ask.text }]), reply: { after: 1, seat: 1 } };
    const record = {
      version: 1,
      revision: sheet.revision,
      decisions: [decision(0), decision(1), last],
    };
    expect(() => checkLogic(sheet, { ...record, decisions: [decision(2)] })).toThrow(/被追问者/);
    expect(() => checkLogic(sheet, record)).toThrow(/没有再次发言/);
    last.status = '原局争议';
    expect(checkLogic(sheet, record)).toMatchObject({ noTurn: [2], disputed: [2] });
    const longer = reel(lead, ask, say(1, '我投3号。'), end);
    const hidden = logicSheet(longer, publicGame, post);
    expect(() => checkLogic(hidden, { ...record, revision: hidden.revision })).toThrow(/不能剪掉/);
    const answered = logicSheet(longer, longer, post);
    expect(
      checkLogic(answered, {
        ...record,
        revision: answered.revision,
        decisions: [decision(0), decision(1), decision(2), { ...last, i: 3 }],
      }).noTurn,
    ).toEqual([]);
  });
  it('自动卡片也要有已播出处，角色剪辑不套用其他视角的手选开场', () => {
    const { live, cut, first } = debate();
    const auto = logicSheet(live, cut.game, cut.review);
    expect(auto.live.references).toEqual([{ at: 2, i: 1, text: why }]);
    const noPremise: Reel = {
      ...cut.game,
      scenes: cut.game.scenes.map((s) => ({ ...s, text: s.text.replace(why, '') })),
    };
    expect(() => logicSheet(live, noPremise, cut.review)).toThrow(/自动提示卡/);
    const hero: Reel = {
      ...live,
      cast: live.cast.map((a) => (a.seat === 1 ? { ...a, role: 'villager' as const } : a)),
    };
    expect(() =>
      logicSheet(live, hero, post, {
        version: 1,
        opening: [{ marker: first.marker, subtitle: true, text: first.text }],
      }),
    ).not.toThrow();
  });
  it('有限称呼按当前说话人和对话目标生效', () => {
    const self = say(3, '当我凑数的？'),
      ask: Scene = { ...say(4, '你投谁？'), kind: 'question', target: 1 },
      answer: Scene = { ...say(1, '4号，我会告诉你。'), kind: 'answer', target: 4 };
    const edit = {
      version: 1 as const,
      adjustments: [
        { marker: self.marker, from: '当我', to: '当本喵' },
        { marker: answer.marker, from: '4号', to: '大肥鱼' },
      ],
    };
    const r = applyAddresses(reel(self), reel(reveal, ask, answer), edit);
    expect(r.game.scenes[0]?.text).toBe('当本喵凑数的？');
    expect(r.review.scenes[2]?.text).toBe('大肥鱼，我会告诉你。');
    expect(() =>
      applyAddresses(reel(self), reel(reveal, ask, { ...answer, target: 2 }), edit),
    ).toThrow(/同一席/);
  });
  it('试听后的文件、顺序、座号和字幕必须与精剪相同', async () => {
    const line = say(1, '好');
    const wav = Buffer.from('approved'),
      sha256 = createHash('sha256').update(wav).digest('hex');
    const one = { seat: 1, text: line.text, starts: [0, 0.8], sha256 };
    const plan = { revision: 'one', clips: [one, null] };
    const check = (s: Scene, bytes = wav) =>
      checkedTakes('one', plan, [s, reveal], async () => bytes);
    await expect(check(line)).resolves.toEqual(plan.clips);
    await expect(check({ ...line, seat: 2 })).rejects.toThrow(/发言人/);
    await expect(check({ ...line, text: '不好' })).rejects.toThrow(/文字/);
    await expect(check(line, Buffer.from('pickup'))).rejects.toThrow(/替换/);
    await expect(checkedTakes('two', plan, [line], async () => wav)).rejects.toThrow(/审片/);
  });
});

describe('悬疑正片的制作后记', () => {
  const revision = 'b'.repeat(64);
  const line = {
    chapter: '回看这一局',
    title: '她为什么投我？',
    text: '这一票是她投给我的。',
    expression: 'neutral',
  };
  const vote: Scene = {
    ...reveal,
    kind: 'event',
    title: '放逐投票',
    board: { kind: 'vote', votes: [{ seat: 2, target: 6, halfVotes: 3 }] },
  };
  const source = reel(say(2, '我怀疑6号。'), vote);
  const script = {
    revision,
    seat: 6,
    options: [
      ['A', '视角'],
      ['B', '狼队'],
      ['C', '换游戏'],
    ],
    lines: [
      { ...line, panel: { kind: 'votes', i: 1 } },
      {
        ...line,
        panel: { kind: 'quotes', label: '当时的发言', notes: [{ i: 0, text: '我怀疑6号' }] },
      },
      { ...line, chapter: '下期你来选', panel: { kind: 'poll', pick: 1 } },
    ],
  };
  it('只给放映端追加独白，引用正片对应的选手、票权和原话，独立绑定录音', () => {
    const before = structuredClone([source, post]);
    const note = prepareAfterword(script, revision, source, post);
    expect(note.segments.map((x) => x.scene.seat)).toEqual([6, 6, 6]);
    expect(note.segments[0]?.afterword?.panel).toMatchObject({
      kind: 'votes',
      votes: [{ seat: 2, target: 6, halfVotes: 3 }],
    });
    expect(note.segments[1]?.scene.cut).toMatchObject({ notes: [{ seat: 2, text: '我怀疑6号' }] });
    expect(note.segments[2]?.afterword).toMatchObject({
      number: 3,
      total: 3,
      panel: { pick: 1, options: script.options },
    });
    expect([source, post]).toEqual(before);
    expect(prepareAfterword(script, revision, source, post).revision).toBe(note.revision);
    expect(
      prepareAfterword({ ...script, lines: [line] }, revision, source, post).revision,
    ).not.toBe(note.revision);
  });
  it('正片版本不符、误引、心声、假票型或缺选项均不渲染', () => {
    const build = (game: Reel, params: unknown = script) =>
      prepareAfterword(params, revision, game, post);
    expect(() => build(source, { ...script, revision: 'c'.repeat(64) })).toThrow(/改剪/);
    expect(() => build(reel(say(2, '我不怀疑6号。'), vote))).toThrow(/引文/);
    expect(() => build(reel({ ...say(2, '我怀疑6号。'), kind: 'thought' }, vote))).toThrow(/引文/);
    expect(() => build(reel(say(2, '我怀疑6号。'), reveal))).toThrow(/票型/);
    expect(() => build(source, { ...script, options: undefined })).toThrow(/缺少/);
  });
});
