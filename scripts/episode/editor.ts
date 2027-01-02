import { readFile } from 'node:fs/promises';
import { projectFilm, type Film } from '../../src/server/studio/film';
import { z } from 'zod';
import { studioName } from '../../src/shared/studio-families';
import { CHARACTER_IDS } from '../../src/shared/characters';
import { isIntro, type Reel, type Scene } from '../../src/shared/studio';
import { isPublicLine, publicVoteNote, type Plan } from '../../src/server/studio/edition';

/** 编辑题签仅用于节目卡。节选按原序逐字引用，称呼和转述另核，不能修改投票。 */
const excerpt = z.strictObject({
  marker: z.uuid(),
  text: z.string().trim().min(1),
  from: z.number().nonnegative(),
  to: z.number().positive(),
  seconds: z.number().positive().max(30),
});
const subtitle = z.strictObject({
  marker: z.uuid(),
  text: z.string().trim().min(1),
  subtitle: z.literal(true),
});
const opening = z.array(z.union([excerpt, subtitle])).min(1);
const label = z.string().trim().min(1).max(14);
const question = z.string().trim().min(1).max(38);
const quote = z.strictObject({ marker: z.uuid(), text: z.string().trim().min(1).max(38) });
export const EditListSchema = z.strictObject({
  version: z.literal(1),
  // 主创选定的一段未说完的公开原话。括注只在该段末尾显示。
  timeoutCaption: z.uuid().optional(),
  // 狼队专题只接受本局镜头标识和逐字摘录。投票人、出局者、最终刀口从影片投影取。
  packStory: z
    .strictObject({
      exits: z.tuple([quote, quote]),
      lastKnife: z.uuid(),
      selfVote: quote.extend({ echo: z.uuid() }),
    })
    .optional(),
  pickups: z.array(z.uuid()).optional(),
  adjustments: z
    .array(
      z.strictObject({
        marker: z.uuid(),
        from: z.string().min(1),
        to: z.string().min(1),
        cite: quote.optional(),
      }),
    )
    .optional(),
  opening: opening.optional(),
  story: z.strictObject({ character: z.enum(CHARACTER_IDS), opening }).optional(),
  interviews: z.array(z.uuid()).length(4).optional(),
  feature: z
    .strictObject({
      title: label,
      hook: question,
      outro: question,
      leads: z.tuple([z.uuid(), z.uuid()]),
      pause: z.strictObject({ before: z.uuid(), title: label, question }),
      // 旧剪辑单也以此标记全知版的局内心声。
      replay: z.uuid().optional(),
    })
    .optional(),
  notes: z
    .array(
      z.strictObject({
        at: z.uuid(),
        label,
        quotes: z.array(quote).min(1).max(2),
      }),
    )
    .optional(),
  subtitles: z
    .strictObject({
      charactersPerSecond: z.number().min(5).max(10),
      trims: z.array(
        z.strictObject({ marker: z.uuid(), keep: z.array(z.string().trim().min(1)).min(1) }),
      ),
    })
    .optional(),
});
export type EditList = z.infer<typeof EditListSchema>;

/** 仅在已经投影的字幕试剪版里节选公开对白。相邻段落间明确标出删节，不能拼字造句。 */
export function trimDaylight(game: Reel, publicGame: Reel, edit: EditList): Reel {
  const timeout = edit.timeoutCaption;
  if (!edit.subtitles && !timeout) return game;
  const selected = new Map<string, string>();
  for (const { marker, keep } of edit.subtitles?.trims ?? []) {
    const source = publicGame.scenes.find((s) => s.marker === marker);
    if (
      !source ||
      source.kind !== 'speech' ||
      !source.seat ||
      source.night ||
      source.audio ||
      !game.scenes.some((s) => s.marker === marker && s.text === source.text && !s.audio) ||
      selected.has(marker) ||
      publicGame.cast.some((a) => a.role)
    )
      throw new Error('节选须对应本局唯一的公开字幕发言');
    let cursor = 0;
    for (const part of keep) {
      const start = source.text.indexOf(part, cursor);
      if (start < 0) throw new Error('节选必须按发言原序逐字引用');
      cursor = start + part.length;
    }
    selected.set(marker, keep.join('……'));
  }
  if (timeout) {
    const line = publicGame.scenes.find((s) => s.marker === timeout);
    const matches = game.scenes.filter((s) => s.marker === timeout);
    if (
      !line?.seat ||
      line.kind !== 'speech' ||
      line.night ||
      publicGame.cast.some((a) => a.role) ||
      matches.length !== 1 ||
      matches[0]?.text !== line.text ||
      selected.has(timeout) ||
      edit.adjustments?.some((a) => a.marker === timeout)
    )
      throw new Error('超时括注只能标在一段未改动的公开发言上');
  }
  return {
    ...game,
    scenes: game.scenes.map((s) => {
      if (s.marker === timeout) return { ...s, timeoutCaption: true as const };
      const text = selected.get(s.marker);
      return text ? { ...s, title: s.title + ' · 节选', text } : s;
    }),
  };
}

/** 只应用本集为该句生成的补录，原片始终不改。重映之前用原有投影决定哪些人能听。 */
export async function editedFilm(film: Film, edit: EditList, editor: string): Promise<Film> {
  const replacements = new Map<string, string>();
  for (const clip of edit.pickups ?? []) {
    const { marker } = z
      .strictObject({ marker: z.uuid(), clip: z.literal(clip) })
      .parse(JSON.parse(await readFile(editor + clip + '.json', 'utf8')));
    const matches = film.shots.filter(({ scene }) => scene.marker === marker);
    const shot = matches[0];
    if (
      replacements.has(marker) ||
      matches.length !== 1 ||
      !shot?.scene.seat ||
      !(
        (shot.audience === 'public' && shot.scene.kind === 'speech') ||
        (shot.audience === 'review' &&
          ['question', 'answer', 'closing', 'acceptance'].includes(shot.scene.kind))
      ) ||
      film.shots.some(({ scene }) => scene.audio === clip)
    )
      throw new Error('补录须唯一对应本集的公开或赛后发言，不能挪用原片录音');
    replacements.set(marker, clip);
  }
  return {
    cast: film.cast,
    shots: film.shots.map((s) => {
      const audio = replacements.get(s.scene.marker);
      return audio ? { ...s, scene: { ...s.scene, audio } } : s;
    }),
  };
}

export function daylight(publicGame: Reel) {
  if (publicGame.cast.some((a) => a.role)) throw new Error('选片只读公开视角');
  return publicGame.scenes.filter(isPublicLine);
}

export function editorSheet(publicGame: Reel, review?: Reel) {
  if (review) {
    return review.scenes.flatMap((s, i) => {
      const answer = review.scenes[i + 1];
      if (
        s.kind !== 'question' ||
        answer?.kind !== 'answer' ||
        answer.seat !== s.target ||
        answer.target !== s.seat
      )
        return [];
      return [
        {
          marker: s.marker,
          seat: s.seat,
          target: s.target,
          question: s.text,
          answer: answer.text,
          answerMarker: answer.marker,
        },
      ];
    });
  }
  return daylight(publicGame).map((s, i) => {
    const actor = publicGame.cast.find((a) => a.seat === s.seat);
    if (!actor) throw new Error('原片缺少发言人');
    return {
      line: i + 1,
      marker: s.marker,
      day: s.day,
      phase: s.title,
      seat: s.seat,
      character: actor.character,
      name: studioName(actor),
      text: s.text,
      voiced: !!s.audio,
    };
  });
}

/** 先投影再选句，局内清单不包含底牌、私聊、心声或结算。有定选基准不代表已生成新录音。 */
export function chineseVoiceSheet(film: Film, part: 'game' | 'review') {
  const { cast, scenes } = projectFilm(film, 'audience', part);
  const deliveries = new Map(film.shots.map((s) => [s.scene.marker, s.delivery]));
  return scenes.flatMap((scene) => {
    if (!scene.seat || isIntro(scene)) return [];
    const actor = cast.find((a) => a.seat === scene.seat);
    const family = actor?.family;
    if (!actor || !family) return [];
    return [
      {
        marker: scene.marker,
        seat: scene.seat,
        actor: studioName(actor),
        model: actor.model,
        phase: scene.title,
        text: scene.text,
        delivery: deliveries.get(scene.marker) ?? null,
        reference:
          family === 'grok'
            ? '07 × 14 复选 B，新台词需逐句复听'
            : family === 'seed'
              ? '第二轮 A'
              : '第三轮 C',
        voiced: !!scene.audio,
      },
    ];
  });
}

/** 局内和复盘分开套用。全知与悬疑的预告引用同一组公开发言，单人版可单独选。 */
export function applyEdits(
  base: Plan,
  decisions: EditList,
  publicGame: Reel,
  review?: Reel,
  story?: (typeof CHARACTER_IDS)[number],
): Plan {
  const plan = { ...base };
  const lines = daylight(publicGame);
  const find = (marker: string): Scene => {
    const scene = lines.find((s) => s.marker === marker);
    if (!scene) throw new Error('请引用本局白天的公开原话');
    return scene;
  };
  const feature = decisions.feature;
  if (feature && !story) {
    const [a, b] = feature.leads.map(find);
    if (!a?.seat || !b?.seat || a.seat === b.seat) throw new Error('封面须引用两位不同发言人');
    plan.faces = [a.seat, b.seat];
    plan.title = feature.title;
    plan.hook = feature.hook;
    plan.outro = feature.outro;
    plan.choice = { ...feature.pause, before: find(feature.pause.before) };
    if (feature.replay) plan.thoughts = [find(feature.replay)];
  }
  if (decisions.notes) {
    // 遗言可以承接和引用此前的公开发言，不能拿来冒充竞选或常规轮次。
    const spoken = publicGame.scenes.filter(
      (s) => s.kind === 'speech' && s.seat && !s.night && !isIntro(s),
    );
    const details: NonNullable<Plan['details']> = new Map();
    for (const { at, label, quotes } of decisions.notes) {
      const current = spoken.find((s) => s.marker === at);
      if (!current) throw Error('提示卡须放在公开发言或遗言上');
      if (details.has(at)) throw new Error('同一幕只能有一张引文卡');
      details.set(at, {
        label,
        quotes: quotes.map(({ marker, text }) => {
          const source = publicGame.scenes.find((s) => s.marker === marker);
          if (
            !source ||
            publicGame.scenes.indexOf(source) >= publicGame.scenes.indexOf(current) ||
            (!publicVoteNote(source, text) &&
              (!spoken.includes(source) || !source.text.includes(text)))
          )
            throw new Error('引文必须出自此前的公开发言或已公布的单票');
          return { source, text };
        }),
      });
    }
    plan.details = details;
  }
  if (review) {
    if (decisions.interviews) {
      const sets = editorSheet(publicGame, review);
      const chosen = sets
        .filter((q) => decisions.interviews?.includes(q.marker))
        .map((q) => q.seat);
      if (chosen.length !== 4 || new Set(chosen).size !== 4 || chosen.some((s) => !s))
        throw new Error('复盘须选本局四组不同的完整问答');
      const focal = story && publicGame.cast.find((a) => a.character === story)?.seat;
      if (!focal || chosen.includes(focal)) plan.interview = chosen.filter((s) => s !== undefined);
    }
  }
  if (decisions.packStory) {
    if (story || decisions.opening) throw new Error('放逐片头不能与其他预告混用');
    delete plan.preview;
    delete plan.teaser;
    return plan;
  }
  const clips = story
    ? decisions.story?.character === story
      ? decisions.story.opening
      : undefined
    : decisions.opening;
  if (!clips) return plan;
  let last = -1,
    end = 0;
  plan.preview = clips.map((clip) => {
    const ix = lines.findIndex((s) => s.marker === clip.marker);
    const source = lines[ix];
    if (!source || !source.text.includes(clip.text)) throw new Error('片头须引用本局的公开原话');
    if ('subtitle' in clip) {
      if (source.audio) throw new Error('有声片头请按原声设切点');
      if (ix <= last) throw new Error('字幕版请按原局顺序每句只选一段');
      last = ix;
      end = Infinity;
      return { source, text: clip.text, subtitle: true as const };
    }
    if (!source.audio) throw new Error('片头须引用本局有原声的公开原话');
    if (ix < last || (ix === last && clip.from < end))
      throw new Error('请按原局顺序选择不重叠的片段');
    if (clip.from >= clip.to || clip.to - clip.from + 0.18 > clip.seconds + 1e-6)
      throw new Error('片头音画区间不匹配');
    last = ix;
    end = clip.to;
    return { source, text: clip.text, from: clip.from, to: clip.to, seconds: clip.seconds };
  });
  if (story) {
    const star = publicGame.cast.find((a) => a.character === story)?.seat;
    if (!star || plan.faces[0] !== star || !plan.preview.some((q) => q.source.seat === star))
      throw new Error('单人开场需要主角本人的公开发言');
    // 人物版的片名、封面和收尾同用这一组立绘，搭档来自最终选段。
    const partner = plan.preview.find((q) => q.source.seat !== star)?.source.seat;
    plan.faces = partner ? [star, partner] : [star];
  }
  delete plan.teaser;
  return plan;
}
