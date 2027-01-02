import { randomUUID } from 'node:crypto';
import type { SeatId } from '@shared/domain';
import { countVotes } from '@shared/votes';
import { ReelSchema, type Cut, type Edit, type Reel, type Scene } from '@shared/studio';
import type { Film } from './film';

type Quote = { source: Scene; text: string };
type Preview = Quote & ({ from: number; to: number; seconds: number } | { subtitle: true });
type Detail = { label: string; quotes: Quote[] };

/** 剪辑决定由制作端给出。所有能影响悬疑版局内内容的选择只读公开镜头。 */
export interface Plan {
  faces: SeatId[];
  title: string;
  hook: string;
  outro: string;
  preview?: Preview[];
  teaser?: Scene;
  choice?: { before: Scene; title: string; question: string };
  omit?: Scene[];
  summary?: { title: string; lines: Quote[]; seconds: number };
  details?: Map<string, Detail>;
  thoughts: Scene[];
  interview: SeatId[];
}

function blank(anchor: Scene, title: string, text: string, cut: Cut): Scene {
  const { day, night, out, sheriff } = anchor;
  return {
    marker: randomUUID(),
    kind: 'event',
    title,
    text,
    day,
    night,
    out,
    ...(sheriff ? { sheriff } : {}),
    cut,
  };
}

/** 只从已经公开的投票板生成对照卡。头像表示得票人，文字同时标清轮次和投票方向。 */
export function publicVoteNote(scene: Scene, text: string) {
  if (scene.night || scene.kind !== 'event' || scene.board?.kind !== 'vote') return;
  const vote = scene.board.votes.find((v) => v.seat + '→' + v.target === text);
  if (!vote || vote.target === 'abstain' || !scene.text.includes(text)) return;
  const type = scene.title.startsWith('警长竞选')
    ? '警长'
    : scene.title.startsWith('放逐投票')
      ? '放逐'
      : undefined;
  if (!type) return;
  const round = scene.title.includes('重投') ? '重投' : '票';
  return { seat: vote.target, text: '第' + scene.day + '天 · ' + type + round + '　' + text };
}

function snippet(available: Map<string, Scene>, { source, text }: Quote) {
  const s = available.get(source.marker);
  const vote = s && publicVoteNote(s, text);
  if (vote) return vote;
  if (!s?.seat || s.kind !== 'speech' || !s.text.includes(text))
    throw new Error('摘录必须能在本视角原发言中找到');
  return { seat: s.seat, text };
}

// 只取与本次发言或开枪直接相邻的原始独白，不跨天、不将复盘的解释当成当时的决定。
function before(film: Film, anchor: Scene) {
  const index = film.shots.findIndex((s) => s.scene.marker === anchor.marker);
  const previous = film.shots[index - 1];
  const actor = anchor.seat ?? shotOf(anchor)?.shooter;
  if (
    !actor ||
    !previous ||
    previous.scene.kind !== 'thought' ||
    previous.scene.seat !== actor ||
    previous.scene.day !== anchor.day ||
    previous.scene.night !== anchor.night ||
    !Array.isArray(previous.audience) ||
    !previous.audience.includes(actor)
  )
    return;
  return previous.scene;
}

// 兼容已完成片库中没有单独开枪字段的公开公告。只认引擎固定文案。
function shotOf(scene: Scene): Extract<Cut, { kind: 'shot' }> | undefined {
  if (scene.kind !== 'event' || scene.title !== '开枪决定') return;
  const match = /^([1-9]) 号开枪带走 ([1-9]) 号。$/.exec(scene.text);
  if (!match) return;
  return {
    kind: 'shot',
    shooter: Number(match[1]) as SeatId,
    target: Number(match[2]) as SeatId,
    seconds: 5.4,
  };
}

export function isPublicLine(s: Scene) {
  return (
    !!s.seat &&
    s.kind === 'speech' &&
    !s.night &&
    ['竞选发言', '轮流发言', '警长归票', 'PK 发言'].includes(s.title)
  );
}

/** 直接从本版已经剪好的公开发言取镜头，保留原场景、发言卡和同屏引文。
 * 片头有自己的定位标记。还没走到该日，不提前显示警徽和出局状态。
 */
function intro(scenes: Scene[], plan: Plan) {
  const first = scenes[0];
  if (!first) throw new Error('影片未开局');
  function preview(marker: string, clip?: Preview): Scene {
    const s = scenes.find((scene) => scene.marker === marker);
    if (!s || !isPublicLine(s) || (!clip && s.day !== 1))
      throw new Error('片头需要本视角的白天公开发言');
    if (clip && (!s.text.includes(clip.text) || ('subtitle' in clip && s.audio)))
      throw new Error('片头摘录与本视角原句不匹配');
    const excerpt = clip && 'seconds' in clip ? clip : undefined;
    if (
      excerpt &&
      (excerpt.from >= excerpt.to || excerpt.to - excerpt.from + 0.18 > excerpt.seconds + 1e-6)
    )
      throw new Error('片头摘录与原声区间不符');
    // 多人预告抽走了上下文，“上一位”可能已经换人。正片仍保留原来的对照引文。
    const detail = !clip && s.cut?.kind === 'detail' ? { detail: s.cut } : {};
    const result: Scene = {
      ...s,
      marker: randomUUID(),
      out: [],
      text: clip?.text ?? s.text,
      cut: excerpt
        ? {
            kind: 'excerpt',
            from: excerpt.from,
            to: excerpt.to,
            seconds: excerpt.seconds,
            ...detail,
          }
        : { kind: 'teaser', ...detail },
    };
    delete result.sheriff;
    return result;
  }
  const opening = (plan.preview ?? []).map((part) => preview(part.source.marker, part));
  if (plan.teaser) opening.push(preview(plan.teaser.marker));
  opening.push(
    blank(first, plan.title, plan.hook, {
      kind: 'title',
      faces: plan.faces,
      seconds: opening.length ? 3 : 3.5,
    }),
  );
  return opening;
}

/** 安全合并重复阶段提示。平票、分票和弃票必须原样保留。 */
function compact(list: Scene[]) {
  const result: Scene[] = [];
  for (const [i, s] of list.entries()) {
    const next = list[i + 1];
    const prev = result.at(-1);
    if (s.kind === 'event' && s.title === '上警' && next?.board?.kind === 'candidates') continue;
    if (
      s.kind === 'event' &&
      s.title === '警长定序' &&
      prev?.title === '天亮公布' &&
      prev.day === s.day
    ) {
      result[result.length - 1] = { ...prev, text: prev.text + '\n' + s.text };
      continue;
    }
    const votes = s.board;
    const attack = next?.board;
    if (
      s.day > 1 &&
      votes?.kind === 'nightVote' &&
      !votes.tied?.length &&
      next?.day === s.day &&
      attack?.kind === 'attack' &&
      votes.votes.length === attack.wolves.length &&
      attack.wolves.every((w) =>
        votes.votes.some((v) => v.seat === w && v.target === attack.target),
      )
    )
      continue;
    result.push(s);
  }
  return result;
}

function editGame(game: Reel, plan: Plan, film?: Film) {
  const sources = new Map(game.scenes.map((s) => [s.marker, s]));
  const scenes: Scene[] = [];
  const skip = new Set((plan.omit ?? []).map((s) => s.marker));
  const summary = plan.summary;
  const thoughtAt = new Set(plan.thoughts.map((s) => s.marker));
  for (const s of compact(game.scenes)) {
    if (summary?.lines[0]?.source.marker === s.marker) {
      const notes = summary.lines.map((q) => snippet(sources, q));
      scenes.push(
        blank(s, summary.title, notes.map((n) => n.seat + ' 号 · ' + n.text).join('\n'), {
          kind: 'summary',
          notes,
          seconds: summary.seconds,
        }),
      );
    }
    if (
      s.kind === 'speech' &&
      (skip.has(s.marker) || summary?.lines.some((q) => q.source.marker === s.marker))
    )
      continue;
    if (!film && plan.choice?.before.marker === s.marker) {
      scenes.push(
        blank(s, plan.choice.title, plan.choice.question, {
          kind: 'choice',
          faces: plan.faces,
          seconds: Math.max(4.5, Math.ceil(Array.from(plan.choice.question).length / 7) + 1.5),
        }),
      );
    }
    const shot = shotOf(s);
    if (film && (thoughtAt.has(s.marker) || shot)) {
      const thought = before(film, s);
      if (thought) scenes.push(thought);
    }
    const detail = plan.details?.get(s.marker);
    if (s.kind === 'speech' && detail) {
      const notes = detail.quotes.map((q) => snippet(sources, q));
      scenes.push({ ...s, cut: { kind: 'detail', label: detail.label, notes } });
    } else if (shot) scenes.push({ ...s, cut: shot });
    else scenes.push(s);
  }
  return ReelSchema.parse({ cast: game.cast, scenes: [...intro(scenes, plan), ...scenes] });
}

function verdict(s: Scene): Scene {
  const result = { ...s, title: '角色票选 · 本局最大责任人' };
  const first = s.text.split('\n')[0] ?? '';
  if (!/^[1-9]→[1-9](?:\s+[1-9]→[1-9]){8}$/.test(first)) return result;
  const votes = first.split(/\s+/).map((pair) => ({
    seat: Number(pair[0]) as SeatId,
    target: Number(pair[2]) as SeatId,
  }));
  if (new Set(votes.map((v) => v.seat)).size !== 9) return result;
  return { ...result, board: { kind: 'vote', votes: countVotes(votes, null) } };
}

/** 揭晓后直接开始赛后问答。局内发言、心声和行动只在各自的对局视角出现。 */
function editReview(review: Reel, plan: Plan) {
  const start = review.scenes[0];
  if (start?.kind !== 'reveal') throw new Error('复盘必须先揭晓身份');
  const scenes: Scene[] = [start];
  // 以完整问答为单位选择，原有顺序、票选和全部获选者感言不变。
  for (const [i, s] of review.scenes.entries()) {
    if (s.kind === 'question' && s.seat && plan.interview.includes(s.seat)) {
      const answer = review.scenes[i + 1];
      if (answer?.kind === 'answer' && s.target === answer.seat && answer.target === s.seat)
        scenes.push(s, answer);
    }
    if (s.kind === 'verdict') scenes.push(verdict(s));
    if (s.kind === 'closing' || s.kind === 'mvp' || s.kind === 'acceptance') scenes.push(s);
  }
  scenes.push(
    blank(start, '下次再遇见', plan.outro, { kind: 'outro', faces: plan.faces, seconds: 6 }),
  );
  return ReelSchema.parse({ cast: review.cast, scenes });
}

export function projectEdition(
  film: Film,
  view: Edit | 'story',
  game: Reel,
  review: Reel | undefined,
  plan: Plan,
) {
  if (review) return editReview(review, plan);
  if (view === 'suspense' && game.cast.some((a) => a.role)) throw new Error('悬疑版只接收公开投影');
  if (view === 'story' && game.cast.some((a) => Boolean(a.role) !== (a.seat === plan.faces[0])))
    throw new Error('单人故事只接收该角色的投影');
  return editGame(game, plan, view === 'strategy' ? film : undefined);
}
