import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isIntro, isPreview, type Reel, type Scene } from '../../src/shared/studio';
import { studioName } from '../../src/shared/studio-families';
import { publicVoteNote } from '../../src/server/studio/edition';
import type { EditList } from './editor';

/** 先完成两个分区的投影和节选，再决定称呼。不给编辑端任意改写对白的入口。 */
export function applyAddresses(game: Reel, review: Reel, edit: EditList) {
  const substitutions = edit.adjustments ?? [];
  if (!substitutions.length) return { game, review };
  const live = game.scenes.filter((s) => !isIntro(s) && s.kind === 'speech' && !s.night);
  const post = review.scenes.filter((s) => s.cut?.kind !== 'replay');
  const replacements = new Map<string, string>();
  for (const { marker, from, to, cite } of substitutions) {
    const pool = live.some((s) => s.marker === marker) ? live : post;
    const index = pool.findIndex((s) => s.marker === marker);
    const s = pool[index];
    if (
      !s?.seat ||
      s.audio ||
      s.night ||
      !['speech', 'answer', 'question', 'closing', 'acceptance'].includes(s.kind) ||
      replacements.has(marker) ||
      s.text.split(from).length !== 2
    )
      throw Error('称呼只用于本次剪辑独立且可唯一定位的公开发言或赛后对白');
    const self = game.cast.find((a) => a.seat === s.seat);
    const number = from.match(/^([1-9])号，?$/u);
    const who = game.cast.find((a) => a.seat === Number(number?.[1]));
    let name = to;
    if (cite) {
      const previous = pool.slice(0, index).find((a) => a.marker === cite.marker);
      // 限定为署名、逐字转述和可选转折，不能在前后夹入新的观点。
      const [intro, tail, ...extra] = to.split('“' + cite.text + '”');
      const speaker = intro?.match(/^(.+)，你(?:刚才)?说(?:她)?$/u)?.[1];
      if (
        pool !== live ||
        !who ||
        previous?.seat !== who.seat ||
        !previous.text.includes(cite.text) ||
        !speaker ||
        extra.length > 0 ||
        (tail !== '。' && tail !== '。可')
      )
        throw Error('接话必须逐字引用被点名者更早已播出的原话');
      name = speaker;
    }
    // 局中只改直接称呼。查杀、验人、票型等句中指代仍按座号说。
    const direct =
      pool === live
        ? /(?:^|[。！？；])\s*$/u.test(s.text.slice(0, s.text.indexOf(from)))
        : !s.target || s.target === who?.seat;
    name = name.trim().replace(/，$/u, '');
    const addressed =
      who &&
      who.seat !== s.seat &&
      direct &&
      (name === studioName(who) ||
        ((s.target === who.seat || pool[index - 1]?.seat === who.seat) &&
          ((who.family === 'deepseek' && name === '大肥鱼') ||
            (who.family === 'glm' && name === '嘎啦嘛'))));
    const myself =
      self?.family === 'gemini' && from.includes('我') && to === from.replace('我', '本喵');
    if (!addressed && !myself) throw Error('只能改同一席的称呼或已登记的自称：' + marker);
    replacements.set(
      marker,
      s.text.replace(from, () => to),
    );
  }
  for (const { cite } of substitutions) {
    if (
      cite &&
      replacements.has(cite.marker) &&
      !replacements.get(cite.marker)?.includes(cite.text)
    )
      throw Error('称呼调整后引用的原话已被改掉');
  }
  const apply = (reel: Reel): Reel => ({
    ...reel,
    scenes: reel.scenes.map((s) => {
      const text = replacements.get(s.marker);
      return text ? { ...s, text } : s;
    }),
  });
  return { game: apply(game), review: apply(review) };
}

const index = z.number().int().nonnegative();
const comment = z.string().trim().min(1);
const approval = z.strictObject({
  version: z.literal(1),
  revision: z.string(),
  decisions: z.array(
    z.strictObject({
      i: index,
      status: z.enum(['通过', '原局争议']),
      reasoning: comment,
      delivery: comment,
      evidence: z.array(z.strictObject({ i: index, text: comment })),
      reply: z.strictObject({ after: index, seat: z.number().int().min(1).max(9) }).optional(),
    }),
  ),
});

/** 审稿顺序以公开投影为准。片头、剪掉的发言、事后回放不算观众在场上听到的依据。 */
export function logicSheet(
  audience: Reel,
  game: Reel,
  review: Reel,
  edit?: EditList,
  beforeReview = review,
  includePack = false,
) {
  if (audience.cast.some((a) => a.role) || review.scenes[0]?.kind !== 'reveal')
    throw Error('逻辑审片需要独立的公开投影和先揭晓后复盘的剪辑');
  const publicScenes = audience.scenes.filter((s) => !isIntro(s));
  const source = new Map(publicScenes.map((s, order) => [s.marker, { ...s, order }]));
  let lastTurn = -1;
  const publicCut = game.scenes.flatMap((s, i) => {
    if (isIntro(s)) return [];
    const original = source.get(s.marker);
    if (!original) {
      if (s.kind === 'speech' && !s.night) throw Error('发言不属于公开时间线');
      return [];
    }
    if (
      original.seat !== s.seat ||
      original.kind !== s.kind ||
      original.day !== s.day ||
      original.night !== s.night
    )
      throw Error('发言人、日期或镜头类型改变');
    if (s.kind === 'speech') {
      if (original.order <= lastTurn) throw Error('公开发言重复或顺序错误');
      lastTurn = original.order;
    }
    return [
      {
        i,
        order: original.order,
        marker: s.marker,
        seat: s.seat,
        day: s.day,
        title: s.title,
        kind: s.kind,
        original: original.text,
        text: s.text,
        ...(s.timeoutCaption ? { timeoutCaption: true } : {}),
        audio: s.audio,
        ...(s.cut?.kind === 'detail' ? { card: s.cut } : {}),
        ...(original.board?.kind === 'vote' ? { votes: original.board.votes } : {}),
      },
    ];
  });
  const byMarker = new Map(publicCut.map((s) => [s.marker, s]));
  if (edit?.packStory) {
    const exits = game.scenes.filter((s) => s.cut?.kind === 'wolfExit');
    if (!includePack || exits.length !== edit.packStory.exits.length)
      throw Error('狼队专题缺少放逐预告');
    for (const [j, clip] of edit.packStory.exits.entries()) {
      const shot = exits[j],
        last = byMarker.get(clip.marker);
      if (
        game.scenes[j] !== shot ||
        shot?.cut?.kind !== 'wolfExit' ||
        shot.cut.source !== clip.marker ||
        shot.text !== clip.text ||
        !last ||
        last.seat !== shot.seat ||
        !last.text.includes(clip.text)
      )
        throw Error('放逐预告必须对应正片仍在的本人遗言');
    }
  }
  const opening = game.scenes.filter(isPreview);
  const clips = game.cast.filter((a) => a.role).length === 1 ? edit?.story?.opening : edit?.opening;
  if (clips && clips.length !== opening.length) throw Error('片头与选片数量不一致');
  for (const [j, s] of opening.entries()) {
    const clip = clips?.[j];
    const line = clip
      ? byMarker.get(clip.marker)
      : publicCut.find((r) => r.day === s.day && r.seat === s.seat && r.text === s.text);
    if (
      (clip && clip.text !== s.text) ||
      !line ||
      line.seat !== s.seat ||
      !line.text.includes(s.text)
    )
      throw Error('片头引用的原句已被剪掉');
  }

  // 让提示卡和接话都引用观众实际听到的版本。只核对原始逐字稿会漏掉剪掉前提的情况。
  const references: { at: number; i: number; text: string }[] = [];
  for (const note of edit?.notes ?? []) {
    const current = byMarker.get(note.at);
    if (!current) throw Error('提示卡所在发言未进入成片');
    for (const q of note.quotes) {
      const root = byMarker.get(q.marker);
      const scene = source.get(q.marker);
      const vote = scene && publicVoteNote(scene, q.text);
      if (
        !root ||
        root.i >= current.i ||
        !root.text.includes(q.text) ||
        !current.card?.notes.some(
          (n) => n.seat === (vote?.seat ?? root.seat) && n.text === (vote?.text ?? q.text),
        )
      )
        throw Error('提示卡引用的前文在成片中缺失或顺序错误：' + current.i);
      references.push({ at: current.i, i: root.i, text: q.text });
    }
  }
  if (!edit?.notes) {
    for (const current of publicCut) {
      for (const q of current.card?.notes ?? []) {
        // 自动对照卡也可能并列展示本句。只有另一条更早的发言可作前情。
        if (current.seat === q.seat && current.text.includes(q.text)) continue;
        const root = publicCut
          .filter((s) => s.i < current.i && s.seat === q.seat && s.text.includes(q.text))
          .at(-1);
        if (!root) throw Error('自动提示卡的引文未进入在先发言：' + current.i);
        references.push({ at: current.i, i: root.i, text: q.text });
      }
    }
  }
  for (const { marker, cite } of edit?.adjustments ?? []) {
    if (!cite) continue;
    const current = byMarker.get(marker),
      root = byMarker.get(cite.marker);
    if (
      !current ||
      !root ||
      root.i >= current.i ||
      !root.text.includes(cite.text) ||
      !current.text.includes(cite.text)
    )
      throw Error('接话的原句未在正片中按原序保留');
    references.push({ at: current.i, i: root.i, text: cite.text });
  }

  const omitted = Array.from(source.values())
    .filter((s) => s.seat && s.kind === 'speech' && !byMarker.has(s.marker))
    .map(({ order, day, title, text, seat, marker }) => ({
      order,
      day,
      title,
      text,
      seat,
      marker,
    }));
  const post = review.scenes.flatMap((s, j) => {
    if (!s.seat && !(edit?.packStory && s.kind === 'verdict')) return [];
    const anchor = byMarker.get(s.marker);
    if (anchor && (anchor.seat !== s.seat || anchor.text !== s.text))
      throw Error('揭晓后的回放与本局对白不符');
    const raw = beforeReview.scenes[j];
    if (!raw || raw.marker !== s.marker || raw.seat !== s.seat || raw.target !== s.target)
      throw Error('复盘对应的原话或问答对象改变');
    return [
      {
        i: game.scenes.length + j,
        seat: s.seat,
        target: s.target,
        day: s.day,
        title: s.title,
        kind: s.kind,
        text: s.text,
        original: raw.text,
        marker: s.marker,
        audio: s.audio,
        ...(anchor ? { replayOf: anchor.i } : {}),
      },
    ];
  });
  const cast = audience.cast.map((a) => ({ seat: a.seat, name: studioName(a), model: a.model }));
  const cards = game.scenes
    .filter((s) => isIntro(s) || s.cut?.kind === 'choice' || s.cut?.kind === 'summary')
    .map((s) => ({ title: s.title, text: s.text, seat: s.seat }));
  const live = { cast, cards, publicCut, omitted, references };
  // 狼队版单独核对私密讨论、刀票和袭击。公开审片单中没有这些镜头的原文。
  const pack = includePack
    ? {
        wolves: game.cast.filter((a) => a.role === 'wolf').map((a) => a.seat),
        night: game.scenes.flatMap((s, i) =>
          s.night &&
          (s.kind === 'speech' ||
            s.kind === 'thought' ||
            s.board?.kind === 'nightVote' ||
            s.board?.kind === 'attack')
            ? [
                {
                  i,
                  marker: s.marker,
                  day: s.day,
                  kind: s.kind,
                  title: s.title,
                  seat: s.seat,
                  text: s.text,
                  board: s.board,
                },
              ]
            : [],
        ),
      }
    : undefined;
  const revision = createHash('sha256')
    .update(JSON.stringify(pack ? [live, post, edit, pack] : [live, post, edit]))
    .digest('hex');
  return { revision, live, post, pack };
}

export type LogicSheet = ReturnType<typeof logicSheet>;

function reviewLines(sheet: LogicSheet) {
  return [
    ...sheet.live.publicCut,
    ...(sheet.pack?.night ?? []),
    ...sheet.post.filter((s) => s.replayOf === undefined),
  ].sort((a, b) => a.i - b.i);
}

/** 只预填有明确出处的引文。空表不能通过审核，也不覆盖上一份决定。 */
export function reviewTemplate(sheet: LogicSheet) {
  return {
    version: 1,
    revision: sheet.revision,
    decisions: reviewLines(sheet)
      .filter((l) => l.seat)
      .map(({ i }) => ({
        i,
        status: '',
        reasoning: '',
        delivery: '',
        evidence: sheet.live.references
          .filter((r) => r.at === i)
          .map(({ i, text }) => ({ i, text })),
      })),
  };
}

/** Agent 判断观点、立场和语气，程序逐项核实它指定的听得见的依据及回应窗口。 */
export function checkLogic(sheet: LogicSheet, decisions: unknown) {
  const record = approval.parse(decisions);
  if (record.revision !== sheet.revision) throw Error('剪辑内容已变，请重新核对本版逻辑审片单');
  const { publicCut, omitted, references } = sheet.live;
  const lines = reviewLines(sheet);
  const pending = new Set(lines.filter((l) => l.seat).map((l) => l.i));
  const noTurn: number[] = [];
  for (const d of record.decisions) {
    if (!pending.delete(d.i)) throw Error('审片决定重复或不属于本版发言：' + d.i);
    for (const ref of d.evidence) {
      const previous = lines.find((l) => l.i === ref.i);
      if (sheet.pack?.night.some((s) => s.i === ref.i) && publicCut.some((s) => s.i === d.i))
        throw Error('不能把狼队私聊当作白天的公开证据：' + d.i);
      if (ref.i >= d.i || !previous?.text.includes(ref.text))
        throw Error('回应引用了未来信息或观众没听到的前文：' + d.i);
    }
    for (const q of references.filter((r) => r.at === d.i)) {
      if (!d.evidence.some((r) => r.i === q.i && r.text.includes(q.text)))
        throw Error('请逐条核对提示卡或接话引用的前文：' + d.i);
    }
    const here = publicCut.find((s) => s.i === d.i);
    if (here && /没往回收|仍只追问|没(?:有)?(?:回答|回应|接话)/u.test(here.text) && !d.reply)
      throw Error('请标明被追问者和提醒时点，核对回应机会：' + d.i);
    if (d.reply) {
      const { after, seat } = d.reply;
      const prompt = publicCut.find((s) => s.i === after);
      if (
        !here ||
        !prompt?.seat ||
        prompt.seat === seat ||
        after >= d.i ||
        !d.evidence.some((e) => e.i === after)
      )
        throw Error('需要指出本轮在先的提醒或提问：' + d.i);
      if (omitted.some((s) => s.seat === seat && s.order > prompt.order && s.order < here.order))
        throw Error('不能剪掉当事人中间的发言再讨论她是否回应：' + d.i);
      const hadTurn = publicCut.some(
        (s) => s.seat === seat && s.kind === 'speech' && s.i > after && s.i < d.i,
      );
      if (!hadTurn) {
        noTurn.push(d.i);
        if (d.status !== '原局争议')
          throw Error('提问后没有再次发言，不能当成有机会却未回应：' + d.i);
      }
    }
  }
  if (pending.size) throw Error('还有未审发言：' + [...pending].join('、'));
  return {
    count: record.decisions.length,
    disputed: record.decisions.filter((d) => d.status === '原局争议').map((d) => d.i),
    noTurn,
  };
}

const masters = z.strictObject({
  revision: z.string(),
  clips: z.array(
    z
      .strictObject({
        seat: z.number().int().min(1).max(9),
        text: z.string(),
        starts: z.array(z.number().nonnegative()),
        sha256: z.string().length(64),
      })
      .nullable(),
  ),
});

/** 使用实际听过的那条干声。文件名从镜头号派生，剪辑单不提供可执行路径。 */
export async function checkedTakes(
  revision: string,
  plan: unknown,
  scenes: Scene[],
  load: (i: number) => Promise<Buffer>,
) {
  const { revision: forCut, clips } = masters.parse(plan);
  if (forCut !== revision || clips.length !== scenes.length) throw Error('录音清单不属于本次审片');
  for (const [i, s] of scenes.entries()) {
    const c = clips[i];
    if (!c && !s.seat) continue;
    if (!c || c.seat !== s.seat || c.text !== s.text || s.audio)
      throw Error('录音与本镜头的发言人或文字不一致：' + i);
    if (
      createHash('sha256')
        .update(await load(i))
        .digest('hex') !== c.sha256
    )
      throw Error('录音在听校后已被替换：' + i);
  }
  return clips;
}
